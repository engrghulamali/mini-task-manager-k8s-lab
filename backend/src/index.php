<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function respond(int $status, array $data): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_SLASHES);
    exit;
}

function db(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;

    $host = getenv('DB_HOST') ?: 'mysql';
    $port = getenv('DB_PORT') ?: '3306';
    $name = getenv('DB_NAME') ?: 'task_manager';
    $user = getenv('DB_USER') ?: 'task_user';
    $pass = getenv('DB_PASSWORD') ?: 'task_password_dev_only';

    $dsn = "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4";
    $pdo = new PDO($dsn, $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    return $pdo;
}

$method = $_SERVER['REQUEST_METHOD'];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';

if ($path === '/api/health' && $method === 'GET') {
    try {
        db()->query('SELECT 1');
        respond(200, ['status' => 'ok', 'service' => 'php-api', 'database' => 'connected']);
    } catch (Throwable $e) {
        respond(503, ['status' => 'error', 'message' => 'Database unavailable']);
    }
}

if ($path === '/api/tasks' && $method === 'GET') {
    try {
        $tasks = db()->query('SELECT id, title, is_done, created_at FROM tasks ORDER BY id DESC')->fetchAll();
        foreach ($tasks as &$task) {
            $task['id'] = (int)$task['id'];
            $task['is_done'] = (bool)$task['is_done'];
        }
        respond(200, ['data' => $tasks]);
    } catch (Throwable $e) {
        respond(500, ['error' => 'Could not fetch tasks']);
    }
}

if ($path === '/api/tasks' && $method === 'POST') {
    $input = json_decode(file_get_contents('php://input'), true);
    $title = trim((string)($input['title'] ?? ''));
    if ($title === '' || preg_match_all('/./us', $title) > 160) {
        respond(422, ['error' => 'Title is required and must be 160 characters or fewer']);
    }
    try {
        $stmt = db()->prepare('INSERT INTO tasks (title) VALUES (:title)');
        $stmt->execute(['title' => $title]);
        respond(201, ['data' => ['id' => (int)db()->lastInsertId(), 'title' => $title, 'is_done' => false]]);
    } catch (Throwable $e) {
        respond(500, ['error' => 'Could not create task']);
    }
}

if (preg_match('#^/api/tasks/(\d+)$#', $path, $matches)) {
    $id = (int)$matches[1];

    if ($method === 'PATCH') {
        $input = json_decode(file_get_contents('php://input'), true);
        $isDone = (bool)($input['is_done'] ?? false);
        try {
            $stmt = db()->prepare('UPDATE tasks SET is_done = :is_done WHERE id = :id');
            $stmt->execute(['is_done' => $isDone ? 1 : 0, 'id' => $id]);
            if ($stmt->rowCount() === 0) {
                $check = db()->prepare('SELECT id FROM tasks WHERE id = ?');
                $check->execute([$id]);
                if (!$check->fetch()) respond(404, ['error' => 'Task not found']);
            }
            respond(200, ['data' => ['id' => $id, 'is_done' => $isDone]]);
        } catch (Throwable $e) {
            respond(500, ['error' => 'Could not update task']);
        }
    }

    if ($method === 'DELETE') {
        try {
            $stmt = db()->prepare('DELETE FROM tasks WHERE id = ?');
            $stmt->execute([$id]);
            if ($stmt->rowCount() === 0) respond(404, ['error' => 'Task not found']);
            respond(200, ['message' => 'Task deleted']);
        } catch (Throwable $e) {
            respond(500, ['error' => 'Could not delete task']);
        }
    }
}

respond(404, ['error' => 'Route not found']);
