# DigitalOcean DevOps Lab — Mini Task Manager (10 hours)

Goal: one `git push` builds this app and updates it on Kubernetes on DigitalOcean, with the infrastructure created by Terraform.

```text
git push ─► GitHub Actions ─► Container Registry (DOCR)
                                      │
Terraform creates the cluster + DB    ▼
Browser ─► Load Balancer ─► DOKS: frontend ─► php-api ─► Managed MySQL
           └───────────────── private network (VPC) ──────────────┘
```

> **Status of this guide:** both images build and the Terraform passes `terraform validate`. The DigitalOcean commands have not been run against a real account. Check sizes, regions and prices with `doctl` and the control panel before creating anything.

## Rules for the whole lab

- **Never commit** API tokens, database passwords, `ca.crt` or Terraform state.
- The app has **no login**. Use only test data.
- **Delete resources as soon as you finish with them.** Powering off a Droplet does not stop charges.
- Billing is after use. A $5 balance is not a spending limit. Set a billing alert at $3.
- Estimated cost for the whole lab: about $1–7 (from third-party prices; check <https://www.digitalocean.com/pricing>).

| Hour | Topic |
|---|---|
| 1 | Setup |
| 2 | Droplet + Docker Compose |
| 3 | Own images in the Container Registry |
| 4 | Managed MySQL |
| 5 | App Platform |
| 6–7 | Kubernetes (DOKS) |
| 8 | Terraform |
| 9 | CI/CD with GitHub Actions |
| 10 | Monitoring, troubleshooting, clean-up |

---

## Hour 1 — Setup

### 1.1 Account
1. Control panel → **Billing**: check your balance and add a billing alert.
2. Control panel → **API** → generate a token with an expiry date. Copy it once.

### 1.2 Tools
```bash
sudo snap install doctl
sudo snap connect doctl:kube-config
sudo snap connect doctl:dot-docker
sudo snap connect doctl:ssh-keys
doctl auth init            # paste the token
doctl account get
```

### 1.3 SSH key
```bash
ls ~/.ssh/id_ed25519.pub || ssh-keygen -t ed25519
doctl compute ssh-key import lab-key --public-key-file ~/.ssh/id_ed25519.pub
doctl compute ssh-key list
```

### 1.4 Look up what is available
```bash
doctl compute region list
doctl compute size list
doctl kubernetes options sizes
doctl databases options versions --engine mysql
```
This guide uses region `blr1`. Change it everywhere if you choose another.

### 1.5 Prepare the repository and push it

The frontend Dockerfile copies `public/`, and Git does not save empty folders. Without this, a fresh clone fails to build:

```bash
mkdir -p frontend/public && touch frontend/public/.gitkeep
```

Keep secrets out of Git:

```bash
mkdir -p digitalocean
printf '%s\n' '.terraform/' '*.tfstate' '*.tfstate.*' '*.tfvars' 'ca.crt' 'app-spec.rendered.yaml' > digitalocean/.gitignore
```

Push:

```bash
git status                 # read the list before adding
git add .
git commit -m "Prepare DigitalOcean lab"
git push origin main
```

`kubernetes/01-secret.yaml` and `compose.yaml` contain dev passwords. They are fine for local learning. Never reuse them in the cloud.

**Done when:** `doctl account get` works and GitHub shows your files.

---

## Hour 2 — Droplet + Docker Compose

Learn: Droplets, SSH, Cloud Firewall.

### 2.1 Create the Droplet
```bash
doctl compute droplet create lab-vm \
  --region blr1 --size s-1vcpu-2gb --image ubuntu-24-04-x64 \
  --ssh-keys "$(doctl compute ssh-key list --format ID --no-header | head -1)" \
  --wait
doctl compute droplet list
```

### 2.2 Firewall: only SSH and the app
```bash
DROPLET_ID=$(doctl compute droplet list lab-vm --format ID --no-header)
doctl compute firewall create --name lab-fw --droplet-ids "$DROPLET_ID" \
  --inbound-rules "protocol:tcp,ports:22,address:0.0.0.0/0 protocol:tcp,ports:3000,address:0.0.0.0/0" \
  --outbound-rules "protocol:tcp,ports:all,address:0.0.0.0/0 protocol:udp,ports:all,address:0.0.0.0/0"
```
Port 8080 (the PHP API) stays closed on purpose.

### 2.3 Deploy
```bash
ssh root@<DROPLET_IP>

# on the Droplet
curl -fsSL https://get.docker.com | sh
git clone https://github.com/engrghulamali/mini-task-manager-k8s-lab.git
cd mini-task-manager-k8s-lab
sed -i "s/task_password_dev_only/$(openssl rand -hex 16)/g; s/root_password_dev_only/$(openssl rand -hex 16)/g" compose.yaml
docker compose up -d
docker compose ps
```
Open `http://<DROPLET_IP>:3000`. If the repository is private, `git clone` needs a GitHub token.

**Practice:** `docker compose logs -f backend`, reboot the Droplet, and see which containers come back. Then add `restart: unless-stopped` to the services and try again.

### 2.4 Delete it
```bash
exit
doctl compute droplet delete lab-vm
doctl compute firewall list
doctl compute firewall delete <FIREWALL_ID>
```

**Done when:** you opened the app on a public IP, then deleted the Droplet.

---

## Hour 3 — Your own images in DOCR

Learn: registry, tags, why you rebuild after a code change.

### 3.1 Add TLS support to the backend

Managed MySQL requires SSL. In `backend/src/index.php`, replace the `$pdo = new PDO(...)` statement inside `db()` with:

```php
    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ];
    // Managed databases require TLS: DB_CA_CERT holds the CA certificate text.
    $ca = getenv('DB_CA_CERT');
    if ($ca) {
        $caFile = sys_get_temp_dir() . '/db-ca.crt';
        file_put_contents($caFile, $ca);
        $options[PDO::MYSQL_ATTR_SSL_CA] = $caFile;
    }
    $pdo = new PDO($dsn, $user, $pass, $options);
```
Without `DB_CA_CERT` the app behaves as before, so Compose and kind still work.

### 3.2 Create the registry
One repository named `app` with two tags fits registry tiers that allow only one repository.

```bash
doctl registry create <your-unique-name> --subscription-tier starter
doctl registry login
```

### 3.3 Build and push
```bash
export REG=registry.digitalocean.com/<your-unique-name>
docker build -t $REG/app:backend-v1 ./backend
docker build -t $REG/app:frontend-v1 ./frontend
docker push $REG/app:backend-v1
docker push $REG/app:frontend-v1
doctl registry repository list-tags app
```

Commit and push the code change.

**Done when:** both tags are listed.

---

## Hour 4 — Managed MySQL

Learn: managed services, VPC, SSL, trusted sources, backups. It is billed while it exists, so plan to do hours 4–7 close together.

### 4.1 Create the database
```bash
doctl databases create task-db --engine mysql --version 8 \
  --region blr1 --size db-s-1vcpu-1gb --num-nodes 1
doctl databases list
export DB_ID=<ID from the list>
doctl databases db create $DB_ID task_manager
doctl databases connection $DB_ID
```
Creation takes several minutes.

### 4.2 CA certificate
Control panel → Databases → `task-db` → **Download CA certificate**. Save it as `digitalocean/ca.crt`.

### 4.3 Set variables and create the table
Take the values from the control panel (port is usually `25060`):

```bash
export DB_HOST=<public host>
export DB_PORT=25060
export DB_USER=doadmin
export DB_NAME=task_manager
read -rs DB_PASSWORD && export DB_PASSWORD     # paste, press Enter

docker run -i --rm -e MYSQL_PWD="$DB_PASSWORD" mysql:8.0 \
  mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" --ssl-mode=REQUIRED "$DB_NAME" < database/init.sql
```

### 4.4 Test your new backend image against it
```bash
docker run -d --name api-test -p 8080:80 \
  -e DB_HOST -e DB_PORT -e DB_NAME -e DB_USER -e DB_PASSWORD \
  -e DB_CA_CERT="$(cat digitalocean/ca.crt)" \
  $REG/app:backend-v1
curl http://localhost:8080/api/health      # "database":"connected"
docker rm -f api-test
```

**Learn next:** add your IP under **Trusted Sources**, and find the backups tab.

**Done when:** health says `connected`.

---

## Hour 5 — App Platform

Learn: PaaS, internal services, env variables, automatic HTTPS.

### 5.1 Save this as `digitalocean/app-spec.yaml`
```yaml
name: mini-task
region: blr
services:
  - name: backend
    image:
      registry_type: DOCR
      repository: app
      tag: backend-v1
    instance_count: 1
    instance_size_slug: apps-s-1vcpu-0.5gb
    internal_ports: [80]          # no public route
    envs:
      - { key: DB_HOST, value: "${DB_HOST}" }
      - { key: DB_PORT, value: "${DB_PORT}" }
      - { key: DB_NAME, value: "${DB_NAME}" }
      - { key: DB_USER, value: "${DB_USER}" }
      - { key: DB_PASSWORD, value: "${DB_PASSWORD}", type: SECRET }
      - key: DB_CA_CERT
        value: |
          ${DB_CA_CERT}
  - name: frontend
    image:
      registry_type: DOCR
      repository: app
      tag: frontend-v1
    instance_count: 1
    instance_size_slug: apps-s-1vcpu-0.5gb
    http_port: 3000
    envs:
      - { key: PHP_API_URL, value: "http://backend:80" }
      - { key: HOSTNAME, value: "0.0.0.0" }
ingress:
  rules:
    - match: { path: { prefix: / } }
      component: { name: frontend }
```
The file holds only placeholders, so it is safe to commit.

### 5.2 Deploy
```bash
export DB_CA_CERT="$(sed '2,$s/^/          /' digitalocean/ca.crt)"   # indent for YAML
envsubst < digitalocean/app-spec.yaml > digitalocean/app-spec.rendered.yaml
# piped in, because the snap version of doctl cannot read files under /var/www
cat digitalocean/app-spec.rendered.yaml | doctl apps spec validate -
cat digitalocean/app-spec.rendered.yaml | doctl apps create --spec - --wait
doctl apps list
```
Open the URL shown. Use the **public** database host here.

**Practice:** read runtime logs, change the instance count, roll back a deployment.

### 5.3 Delete it
```bash
doctl apps delete <APP_ID>
rm digitalocean/app-spec.rendered.yaml
```

**Done when:** the app worked on an HTTPS URL, then you deleted it.

---

## Hours 6–7 — Kubernetes (DOKS)

Learn: node pools, LoadBalancer Services, private networking, scaling, rollback.

### 6.1 Create the cluster
```bash
doctl kubernetes cluster create task-lab --region blr1 \
  --node-pool "name=workers;size=s-2vcpu-4gb;count=1"
kubectl config current-context        # must be do-blr1-task-lab, not kind
kubectl get nodes
doctl kubernetes cluster registry add task-lab
```

### 6.2 Config and secrets (values from your terminal, not from files)
Use the database **private** host now.

```bash
export DB_HOST=<private host>
kubectl apply -f kubernetes/00-namespace.yaml
kubectl config set-context --current --namespace=task-manager

kubectl create configmap app-config \
  --from-literal=DB_HOST="$DB_HOST" --from-literal=DB_PORT="$DB_PORT" \
  --from-literal=DB_NAME="$DB_NAME" --from-literal=DB_USER="$DB_USER" \
  --from-literal=PHP_API_URL=http://php-api
kubectl create secret generic mysql-secret --from-literal=MYSQL_PASSWORD="$DB_PASSWORD"
kubectl create secret generic db-ca --from-file=DB_CA_CERT=digitalocean/ca.crt
```
Do **not** apply `01-secret`, `02-configmap`, `10-mysql-pvc` or `11-mysql`: the database is managed now.

### 6.3 Deploy
```bash
kubectl apply -f kubernetes/20-php-api.yaml -f kubernetes/30-frontend.yaml
kubectl set image deploy/php-api php-api=$REG/app:backend-v1
kubectl set image deploy/frontend frontend=$REG/app:frontend-v1
kubectl set env deploy/php-api --from=secret/db-ca
kubectl rollout status deploy/php-api
kubectl rollout status deploy/frontend
```

### 6.4 Public load balancer
```bash
kubectl expose deploy frontend --name=frontend-lb --type=LoadBalancer --port=80 --target-port=3000
kubectl get svc frontend-lb -w        # wait for EXTERNAL-IP
```
Open `http://<EXTERNAL-IP>`.

### 6.5 Practice
```bash
kubectl scale deploy/php-api --replicas=3
kubectl get pods -o wide
kubectl delete pod -l app=php-api
kubectl set image deploy/php-api php-api=$REG/app:does-not-exist
kubectl get pods                       # ImagePullBackOff
kubectl rollout undo deploy/php-api
kubectl describe svc frontend-lb
kubectl get events --sort-by=.metadata.creationTimestamp
```

**Done when:** the app works through the load balancer and you have rolled back a bad release.

---

## Hour 8 — Terraform

Learn: providers, state, plan, apply, destroy.

### 8.1 Delete the hand-made resources
```bash
kubectl delete svc frontend-lb         # removes the load balancer
doctl kubernetes cluster delete task-lab
doctl databases delete $DB_ID
```
Keep the registry.

### 8.2 Save this as `digitalocean/main.tf`
```hcl
terraform {
  required_providers {
    digitalocean = {
      source  = "digitalocean/digitalocean"
      version = "~> 2.0"
    }
  }
}

provider "digitalocean" {} # reads DIGITALOCEAN_TOKEN

variable "region" {
  type    = string
  default = "blr1"
}

resource "digitalocean_vpc" "lab" {
  name   = "task-lab-vpc"
  region = var.region
}

data "digitalocean_kubernetes_versions" "current" {}

resource "digitalocean_kubernetes_cluster" "lab" {
  name     = "task-lab"
  region   = var.region
  version  = data.digitalocean_kubernetes_versions.current.latest_version
  vpc_uuid = digitalocean_vpc.lab.id

  node_pool {
    name       = "workers"
    size       = "s-2vcpu-4gb"
    node_count = 1
  }
}

resource "digitalocean_database_cluster" "mysql" {
  name                 = "task-lab-db"
  engine               = "mysql"
  version              = "8"
  size                 = "db-s-1vcpu-1gb"
  region               = var.region
  node_count           = 1
  private_network_uuid = digitalocean_vpc.lab.id
}

resource "digitalocean_database_db" "app" {
  cluster_id = digitalocean_database_cluster.mysql.id
  name       = "task_manager"
}

resource "digitalocean_database_firewall" "mysql" {
  cluster_id = digitalocean_database_cluster.mysql.id

  rule {
    type  = "k8s"
    value = digitalocean_kubernetes_cluster.lab.id
  }
}

data "digitalocean_database_ca" "mysql" {
  cluster_id = digitalocean_database_cluster.mysql.id
}

output "db_host" {
  value = digitalocean_database_cluster.mysql.private_host
}

output "db_port" {
  value = digitalocean_database_cluster.mysql.port
}

output "db_user" {
  value = digitalocean_database_cluster.mysql.user
}

output "db_password" {
  value     = digitalocean_database_cluster.mysql.password
  sensitive = true
}

output "db_ca" {
  value = data.digitalocean_database_ca.mysql.certificate
}
```

### 8.3 Apply
```bash
cd digitalocean
read -rs DIGITALOCEAN_TOKEN && export DIGITALOCEAN_TOKEN
terraform init
terraform plan        # read it before applying
terraform apply
```

### 8.4 Connect the app
```bash
export DB_HOST=$(terraform output -raw db_host)
export DB_PORT=$(terraform output -raw db_port)
export DB_USER=$(terraform output -raw db_user)
export DB_PASSWORD=$(terraform output -raw db_password)
export DB_NAME=task_manager
terraform output -raw db_ca > ca.crt
cd ..

doctl kubernetes cluster kubeconfig save task-lab
doctl kubernetes cluster registry add task-lab
```
Repeat **6.2**, **6.3** and **6.4**. Then create the table from inside the cluster, because only the cluster may reach the database:

```bash
kubectl run db-init -i --rm --restart=Never --image=mysql:8.0 \
  --env="MYSQL_PWD=$DB_PASSWORD" -- \
  mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" --ssl-mode=REQUIRED "$DB_NAME" < database/init.sql
```

Commit `digitalocean/main.tf` and `digitalocean/.terraform.lock.hcl`. Never commit the state file: it contains the database password.

**Done when:** `terraform plan` reports no changes and the app works.

---

## Hour 9 — CI/CD with GitHub Actions

Learn: pipelines, secrets, immutable tags, automatic rollout.

### 9.1 GitHub settings
Repository → **Settings → Secrets and variables → Actions**:
- Secret `DIGITALOCEAN_ACCESS_TOKEN`: your token
- Variable `REGISTRY_NAME`: your registry name

### 9.2 Save this as `.github/workflows/deploy.yml`
```yaml
name: Build and deploy

on:
  push:
    branches: [main]
    paths: ["backend/**", "frontend/**", ".github/workflows/deploy.yml"]

permissions:
  contents: read

concurrency: production

jobs:
  deploy:
    runs-on: ubuntu-latest
    env:
      REG: registry.digitalocean.com/${{ vars.REGISTRY_NAME }}
    steps:
      - uses: actions/checkout@v4

      - uses: digitalocean/action-doctl@v2
        with:
          token: ${{ secrets.DIGITALOCEAN_ACCESS_TOKEN }}

      - run: doctl registry login --expiry-seconds 1200

      - name: Build and push
        run: |
          docker build -t $REG/app:backend-$GITHUB_SHA ./backend
          docker build -t $REG/app:frontend-$GITHUB_SHA ./frontend
          docker push $REG/app:backend-$GITHUB_SHA
          docker push $REG/app:frontend-$GITHUB_SHA

      - name: Deploy
        run: |
          doctl kubernetes cluster kubeconfig save --expiry-seconds 600 task-lab
          kubectl -n task-manager set image deploy/php-api php-api=$REG/app:backend-$GITHUB_SHA
          kubectl -n task-manager set image deploy/frontend frontend=$REG/app:frontend-$GITHUB_SHA
          kubectl -n task-manager rollout status deploy/php-api --timeout=5m
          kubectl -n task-manager rollout status deploy/frontend --timeout=5m
```

### 9.3 Test it
Change a heading in `frontend/app/page.js`, then:

```bash
git add .
git commit -m "Test pipeline"
git push
```
Watch the **Actions** tab, then reload the load balancer IP.

Each build adds two tags. The free registry tier is small, so delete old tags if a push fails for lack of space.

**Done when:** a push changes the live page without you running `kubectl`.

---

## Hour 10 — Monitoring, troubleshooting, clean-up

### 10.1 Monitoring
Look first at the built-in graphs in the control panel (cluster and database). Then:

```bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm install monitoring prometheus-community/kube-prometheus-stack \
  -n monitoring --create-namespace --set alertmanager.enabled=false
kubectl get pods -n monitoring
kubectl get secret -n monitoring monitoring-grafana -o jsonpath='{.data.admin-password}' | base64 -d; echo
kubectl port-forward -n monitoring svc/monitoring-grafana 3001:80
```
Open <http://localhost:3001> (user `admin`) and set the dashboard namespace to `task-manager`. On a single small node some pods may stay `Pending`; `kubectl describe pod` will tell you why.

### 10.2 Break and diagnose
| Break | Look at |
|---|---|
| Wrong image tag | `kubectl get events` |
| Wrong DB password in the Secret, then restart `php-api` | pod readiness, `kubectl logs` |
| Service selector changed | `kubectl get endpointslice` |
| 50 replicas | `kubectl describe pod` (Pending, not enough resources) |

### 10.3 Explain it out loud
- How does a request travel from the browser to the database?
- What does Terraform manage, and what does the pipeline manage?
- When would you pick a Droplet, App Platform or DOKS?
- What is still missing for production? (HTTPS and a domain, login, remote Terraform state, database backups you have restored, alerts)

### 10.4 Clean up — do not skip
```bash
kubectl delete svc frontend-lb
cd digitalocean && terraform destroy && cd ..
doctl registry delete
```

Check that nothing is left:

```bash
doctl compute droplet list
doctl kubernetes cluster list
doctl databases list
doctl compute load-balancer list
doctl compute volume list
doctl apps list
doctl registry get
```
Then check **Billing**, revoke the API token and delete the GitHub secret.

---

## Optional extras
- **Spaces** (object storage): store Terraform state or database dumps there.
- A domain with HTTPS using an Ingress controller and cert-manager.
- Horizontal Pod Autoscaler (needs metrics-server).
