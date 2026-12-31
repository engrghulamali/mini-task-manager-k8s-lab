# Mini Task Manager — Kubernetes Learning Lab

A small three-tier application built to learn Kubernetes networking, workloads, configuration, secrets, storage, health checks, scaling, and troubleshooting.

## Architecture

```text
Browser
  |
  | http://localhost:3000
  v
Next.js frontend (frontend container / frontend Pod)
  |
  | server-side proxy: http://php-api/api/tasks
  v
PHP + Apache API (backend container / backend Pod)
  |
  | PDO / MySQL protocol, TCP 3306
  v
MySQL (mysql container / mysql Pod)
  |
  v
PersistentVolumeClaim -> PersistentVolume
```

The browser only talks to Next.js. The Next.js route handler proxies API calls to PHP from inside the container. The browser never needs to know Kubernetes-only DNS names such as `php-api` or `mysql`.

## Requirements

- Docker Engine and Docker Compose plugin
- Node.js 20.9+ (Node 22 recommended) and npm
- PHP is not required on the host; PHP runs in its container
- kind and kubectl for the Kubernetes labs

## Project layout

```text
frontend/       Next.js UI and server-side API proxy
backend/        PHP REST API
database/       MySQL initialization schema
kubernetes/     Kubernetes manifests, separated by learning topic
compose.yaml    Local Docker Compose environment
```

## Lab 0 — Understand the app before Kubernetes

### 1. Build and run with Docker Compose

From this directory:

```bash
docker compose up --build
```

Open <http://localhost:3000>.

Try creating, completing, and deleting tasks.

Check the containers:

```bash
docker compose ps
docker compose logs -f frontend
docker compose logs -f backend
docker compose logs -f mysql
```

Test the PHP API directly from the host:

```bash
curl http://localhost:8080/api/health
curl http://localhost:8080/api/tasks
```

The frontend is exposed on host port `3000`; PHP is exposed on `8080` for learning/debugging. MySQL is intentionally not published to the host.

Stop the stack:

```bash
docker compose down
```

Keep database data:

```bash
docker compose down
```

Remove the Compose database volume only if you intentionally want to erase the lab database:

```bash
docker compose down -v
```

### 2. Build the images

```bash
docker build -t mini-task-manager-backend:1.0 ./backend
docker build -t mini-task-manager-frontend:1.0 ./frontend
```

Inspect:

```bash
docker images | grep mini-task-manager
```

## Lab 1 — Create a local Kubernetes cluster

Use kind. This project uses a single control-plane and one worker, matching the previous lab topology.

```bash
kind create cluster --name dev-cluster --config kind-config.yaml
kubectl cluster-info
kubectl get nodes -o wide
```

Load your locally built images into kind (kind nodes have their own containerd image stores):

```bash
kind load docker-image mini-task-manager-backend:1.0 --name dev-cluster
kind load docker-image mini-task-manager-frontend:1.0 --name dev-cluster
```

If you build new image versions, load them again. Do not use `latest` for this lab; explicit tags make image changes easier to understand.

## Lab 2 — Deploy resources in a deliberate order

The manifests are in `kubernetes/`. Apply them one stage at a time.

### A. Namespace, Secret and ConfigMap

```bash
kubectl apply -f kubernetes/00-namespace.yaml
kubectl apply -f kubernetes/01-secret.yaml
kubectl apply -f kubernetes/02-configmap.yaml
kubectl get namespace task-manager
kubectl -n task-manager get secret,configmap
```

The Secret contains a simple lab password. It is not a production secret-management solution. Do not commit real credentials.

### B. MySQL storage and database

```bash
kubectl apply -f kubernetes/10-mysql-pvc.yaml
kubectl get pvc -n task-manager
kubectl apply -f kubernetes/11-mysql.yaml
kubectl get pods,svc,pvc -n task-manager -w
```

Wait until the MySQL Pod is Ready. Inspect:

```bash
kubectl describe pod -n task-manager -l app=mysql
kubectl logs -n task-manager deploy/mysql
```

Key concepts: PVC, PV, StorageClass, Deployment, Pod, Service, readiness probe, environment variables, Secret.

### C. PHP API

```bash
kubectl apply -f kubernetes/20-php-api.yaml
kubectl get pods,svc -n task-manager -w
```

Test from inside the cluster:

```bash
kubectl run curl-test -n task-manager --rm -it --restart=Never \
  --image=curlimages/curl:8.12.1 -- \
  curl -sS http://php-api/api/health
```

Then:

```bash
kubectl run curl-test -n task-manager --rm -it --restart=Never \
  --image=curlimages/curl:8.12.1 -- \
  curl -sS http://php-api/api/tasks
```

Key concepts: ClusterIP Service, service DNS, selectors, endpoints, Pod-to-Pod networking.

### D. Next.js frontend

```bash
kubectl apply -f kubernetes/30-frontend.yaml
kubectl get pods,svc -n task-manager
```

Expose it locally using port-forward:

```bash
kubectl port-forward -n task-manager service/frontend 3000:3000
```

Open <http://localhost:3000>.

Keep the port-forward terminal open while using the app. This is a local learning access method, not an Ingress configuration.

## Lab 3 — Trace each connection

### Browser -> Next.js

```text
Browser -> localhost:3000 -> port-forward -> frontend Service -> frontend Pod
```

### Next.js -> PHP

The Next.js route handler runs inside the frontend container and sends requests to:

```text
http://php-api/api/tasks
```

Kubernetes DNS resolves `php-api` to the ClusterIP Service in the same namespace. The Service forwards to a ready Pod selected by `app: php-api`.

### PHP -> MySQL

PHP uses these environment variables:

```text
DB_HOST=mysql
DB_PORT=3306
DB_NAME=task_manager
DB_USER=task_user
DB_PASSWORD=(from Secret)
```

`mysql` resolves to the MySQL Service. PHP connects to TCP port 3306.

### Inspect DNS and Service endpoints

```bash
kubectl get svc -n task-manager
kubectl get endpointslice -n task-manager
kubectl get pods -n task-manager -o wide --show-labels
kubectl describe svc php-api -n task-manager
kubectl describe svc mysql -n task-manager
```

## Lab 4 — Explore self-healing

Delete one frontend Pod:

```bash
kubectl delete pod -n task-manager -l app=frontend --wait=false
kubectl get pods -n task-manager -w
```

The Deployment's ReplicaSet controller creates a replacement to restore the desired replica count.

Repeat with the PHP Pod. Do not delete the MySQL PVC.

## Lab 5 — Scale the stateless tiers

```bash
kubectl scale deployment/frontend -n task-manager --replicas=3
kubectl scale deployment/php-api -n task-manager --replicas=2
kubectl get pods -n task-manager -o wide
kubectl get endpointslice -n task-manager
```

The Services provide stable addresses and distribute connections across ready matching Pods. MySQL remains one replica in this beginner lab because it is stateful; simply scaling a single MySQL Deployment to multiple replicas is not a safe database HA design.

Return to one replica:

```bash
kubectl scale deployment/frontend -n task-manager --replicas=1
kubectl scale deployment/php-api -n task-manager --replicas=1
```

## Lab 6 — Prove database persistence

1. Create a task in the UI.
2. Delete the MySQL Pod (not the PVC):

```bash
kubectl delete pod -n task-manager -l app=mysql
kubectl get pods -n task-manager -w
```

3. Wait for MySQL to become Ready, refresh the UI, and confirm the task remains.

The Pod was replaced, but the PVC-backed data directory survived. This is the difference between a Pod's lifecycle and persistent storage lifecycle.

## Lab 7 — Troubleshooting checklist

```bash
kubectl get all,pvc -n task-manager
kubectl get events -n task-manager --sort-by=.metadata.creationTimestamp
kubectl describe pod -n task-manager <pod-name>
kubectl logs -n task-manager deploy/frontend
kubectl logs -n task-manager deploy/php-api
kubectl logs -n task-manager deploy/mysql
```

Common meanings:

- `Pending`: scheduling or volume provisioning issue.
- `ImagePullBackOff`: image name/tag unavailable to the node.
- `CrashLoopBackOff`: process repeatedly exits; inspect logs.
- Service has no endpoints: selector labels do not match ready Pods.
- PHP cannot connect to MySQL: inspect Service name, credentials, MySQL readiness and logs.

## Lab 8 — Clean up

Delete the application resources:

```bash
kubectl delete namespace task-manager
```

This deletes the namespace's workloads and PVC. Depending on the StorageClass reclaim policy, the underlying local PV data may also be deleted. This is destructive to the lab database.

Delete the cluster when you have finished all local labs:

```bash
kind delete cluster --name dev-cluster
```

Keep Docker images if you plan to repeat the lab. Do not run `docker system prune` as a generic cleanup step on a machine with other projects.

## Important production notes

This is a deliberately small learning project, not a production blueprint:

- The Secret is a demo credential; use an external secret manager or proper encryption/RBAC in production.
- MySQL is a single instance, not highly available.
- The PVC uses the kind local-path provisioner and is tied to this local cluster.
- The PHP and frontend images are simple learning images; production images should be hardened and scanned.
- No TLS, authentication, backups, resource policies, NetworkPolicies, or production ingress are configured.
- `kubectl port-forward` is used instead of exposing the app publicly.

## What to learn from this project

| Concept | Where to inspect |
|---|---|
| Image vs container | `docker images`, `docker ps` |
| Deployment and ReplicaSet | `kubectl get deploy,rs -n task-manager` |
| Pod | `kubectl get pods -o wide -n task-manager` |
| Service | `kubectl get svc -n task-manager` |
| Service selectors/endpoints | `kubectl describe svc`, `kubectl get endpointslice` |
| Cluster DNS | `http://php-api` and `http://mysql` from Pods |
| ConfigMap | `kubectl get configmap -o yaml -n task-manager` |
| Secret | `kubectl describe secret -n task-manager` |
| Storage | `kubectl get pvc,pv -n task-manager` |
| Self-healing | delete a Pod and watch its replacement |
| Scaling | `kubectl scale deployment ...` |
| Health checks | `kubectl describe pod ...` |
| Logs/events | `kubectl logs`, `kubectl get events` |

Take it one lab at a time. Do not apply every manifest at once; the staged order is designed to make each connection observable.
