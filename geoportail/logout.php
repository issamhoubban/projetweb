<?php
require __DIR__ . '/auth.php';
if ($_SERVER['REQUEST_METHOD'] === 'POST' && csrf_ok()) {
  $_SESSION = [];
  session_destroy();
}
header('Location: login.php');
exit;
