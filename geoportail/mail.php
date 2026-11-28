<?php
require_once __DIR__ . '/config.php';
use PHPMailer\PHPMailer\PHPMailer;

// Envoie un e-mail texte. Sans MAIL_HOST (développement), écrit le message dans data/outbox.php.
function send_mail(string $to, string $subject, string $text): bool {
  if (MAIL_HOST === '') {
    $entry = '[' . date('c') . "] À : $to | $subject\n$text\n-----\n";
    return file_put_contents(__DIR__ . '/data/outbox.php', $entry, FILE_APPEND | LOCK_EX) !== false;
  }
  require_once __DIR__ . '/lib/PHPMailer/Exception.php';
  require_once __DIR__ . '/lib/PHPMailer/PHPMailer.php';
  require_once __DIR__ . '/lib/PHPMailer/SMTP.php';
  try {
    $m = new PHPMailer(true);
    $m->isSMTP();
    $m->Host = MAIL_HOST;
    $m->Port = MAIL_PORT;
    $m->SMTPAuth = MAIL_USER !== '';
    $m->Username = MAIL_USER;
    $m->Password = MAIL_PASS;
    $m->SMTPSecure = MAIL_SECURE === 'ssl' ? PHPMailer::ENCRYPTION_SMTPS : PHPMailer::ENCRYPTION_STARTTLS;
    $m->CharSet = 'UTF-8';
    $m->setFrom(MAIL_FROM, MAIL_FROM_NAME);
    $m->addAddress($to);
    $m->Subject = $subject;
    $m->Body = $text;
    $m->isHTML(false);
    return $m->send();
  } catch (\Throwable $e) {
    error_log('Envoi e-mail impossible : ' . $e->getMessage());
    return false;
  }
}
