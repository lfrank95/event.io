<?php
// Sehr schlanker, abhaengigkeitsfreier SMTP-Client (kein PHPMailer/Composer noetig -
// auf IONOS-Webhosting ohne SSH/Composer laesst sich das so am einfachsten einbinden).
// Unterstuetzt: implizites TLS (Port 465) und STARTTLS (Port 587/25), AUTH LOGIN.

class SmtpMailer
{
    private string $host;
    private int $port;
    private string $username;
    private string $password;
    private $sock;

    public function __construct(string $host, int $port, string $username, string $password)
    {
        $this->host = $host;
        $this->port = $port;
        $this->username = $username;
        $this->password = $password;
    }

    private function readResponse(): string
    {
        $data = '';
        while ($line = fgets($this->sock, 515)) {
            $data .= $line;
            // Mehrzeilige Antworten haben "250-", die letzte Zeile "250 " (mit Leerzeichen)
            if (isset($line[3]) && $line[3] === ' ') break;
        }
        return $data;
    }

    private function command(string $cmd): string
    {
        fwrite($this->sock, $cmd . "\r\n");
        return $this->readResponse();
    }

    private function expect(string $response, array $codes, string $context): void
    {
        $code = (int)substr($response, 0, 3);
        if (!in_array($code, $codes, true)) {
            throw new RuntimeException("SMTP-Fehler bei $context: " . trim($response));
        }
    }

    /**
     * Sendet eine einzelne HTML-Mail. Wirft eine Exception bei jedem Fehler -
     * der Aufrufer (api.php) faengt das ab und meldet es dem Frontend.
     */
    // Verbindung aufbauen, TLS aushandeln und anmelden (gemeinsam fuer send() und test()).
    private function open(): void
    {
        $useImplicitTls = ($this->port === 465);
        $transport = $useImplicitTls ? 'ssl://' : 'tcp://';
        $this->sock = @stream_socket_client(
            $transport . $this->host . ':' . $this->port,
            $errno, $errstr, 15,
            STREAM_CLIENT_CONNECT,
            stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true]])
        );
        if (!$this->sock) {
            throw new RuntimeException("Verbindung zum SMTP-Server fehlgeschlagen: $errstr ($errno)");
        }
        stream_set_timeout($this->sock, 15);

        $this->expect($this->readResponse(), [220], 'Begruessung');
        $heloHost = $_SERVER['SERVER_NAME'] ?? 'localhost';
        $this->expect($this->command("EHLO $heloHost"), [250], 'EHLO');

        if (!$useImplicitTls) {
            $this->expect($this->command('STARTTLS'), [220], 'STARTTLS');
            if (!stream_socket_enable_crypto($this->sock, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
                throw new RuntimeException('TLS-Verschluesselung konnte nicht aufgebaut werden.');
            }
            $this->expect($this->command("EHLO $heloHost"), [250], 'EHLO nach STARTTLS');
        }

        $this->expect($this->command('AUTH LOGIN'), [334], 'AUTH LOGIN');
        $this->expect($this->command(base64_encode($this->username)), [334], 'Benutzername');
        $this->expect($this->command(base64_encode($this->password)), [235], 'Passwort (Zugangsdaten pruefen)');

    }

    // Nur pruefen, ob Verbindung und Anmeldung klappen - es wird nichts versendet.
    public function test(): void
    {
        try { $this->open(); $this->command('QUIT'); }
        finally { if (is_resource($this->sock)) fclose($this->sock); }
    }

    public function send(string $toEmail, string $toName, string $fromEmail, string $fromName, string $subject, string $htmlBody, string $bcc = '', string $ics = ''): void
    {
        // Zeilenumbrueche in Namen/Adressen/Betreff wuerden zusaetzliche Kopfzeilen einschleusen
        [$toEmail, $toName, $fromEmail, $fromName, $subject, $bcc] = array_map(fn($v) => trim(preg_replace('/[\r\n]+/', ' ', $v)), [$toEmail, $toName, $fromEmail, $fromName, $subject, $bcc]);
        $this->open();
        $heloHost = $_SERVER['SERVER_NAME'] ?? 'localhost';
        $this->expect($this->command('MAIL FROM:<' . $fromEmail . '>'), [250], 'MAIL FROM');
        $this->expect($this->command('RCPT TO:<' . $toEmail . '>'), [250, 251], 'RCPT TO');
        if ($bcc !== '' && strcasecmp($bcc, $toEmail) !== 0) $this->expect($this->command('RCPT TO:<' . $bcc . '>'), [250, 251], 'RCPT TO (Bcc)');
        $this->expect($this->command('DATA'), [354], 'DATA');

        $boundaryDate = date('r');
        $messageId = '<' . bin2hex(random_bytes(16)) . '@' . $heloHost . '>';
        $headers = [
            'From: ' . $this->encodeHeaderName($fromName) . ' <' . $fromEmail . '>',
            'To: ' . ($toName ? $this->encodeHeaderName($toName) . ' <' . $toEmail . '>' : $toEmail),
            'Subject: ' . $this->encodeHeaderName($subject),
            'Date: ' . $boundaryDate,
            'Message-ID: ' . $messageId,
            'MIME-Version: 1.0',
        ];
        // base64: keine ueberlangen Zeilen, keine Zeilen mit Punkt am Anfang, Umlaute bleiben heil
        $html = "Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($htmlBody));
        if ($ics === '') {
            [$typeHeaders, $body] = explode("\r\n\r\n", $html, 2);
            $headers[] = $typeHeaders;
        } else {
            $b = 'b' . bin2hex(random_bytes(12));
            $headers[] = "Content-Type: multipart/mixed; boundary=\"$b\"";
            $body = "--$b\r\n$html\r\n--$b\r\nContent-Type: text/calendar; charset=UTF-8; name=\"termine.ics\"\r\n"
                . "Content-Disposition: attachment; filename=\"termine.ics\"\r\nContent-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($ics)) . "--$b--";
        }
        $data = implode("\r\n", $headers) . "\r\n\r\n" . $body . "\r\n.";
        $this->expect($this->command($data), [250], 'Nachricht senden');

        $this->command('QUIT');
        fclose($this->sock);
    }

    private function encodeHeaderName(string $text): string
    {
        // Einfaches RFC2047-Encoding, falls Umlaute/Sonderzeichen im Namen/Betreff stehen
        if (preg_match('/[^\x20-\x7E]/', $text)) {
            return '=?UTF-8?B?' . base64_encode($text) . '?=';
        }
        return $text;
    }
}
