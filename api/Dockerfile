FROM php:8.2-apache

RUN docker-php-ext-install pdo pdo_mysql \
    && a2enmod rewrite proxy proxy_http proxy_wstunnel

# Uploads duerfen niemals direkt per Web-Anfrage abrufbar oder gar als PHP ausfuehrbar sein -
# heruntergeladen wird ausschliesslich ueber api.php?action=download_file, das die Datei
# selbst per PHP liest (readfile()), ganz ohne dass Apache den Ordner direkt bedienen muss.
# Bewusst als eigene Apache-Konfiguration statt einer .htaccess-Datei im Ordner selbst -
# .htaccess wird von Apache in der Grundeinstellung oft ignoriert (AllowOverride None), eine
# eigene Konfigurationsdatei greift dagegen immer, unabhaengig von dieser Einstellung.
RUN { \
        echo '<Directory /var/www/html/uploads>'; \
        echo '    php_admin_flag engine off'; \
        echo '    Require all denied'; \
        echo '</Directory>'; \
    } > /etc/apache2/conf-available/uploads-lockdown.conf \
    && a2enconf uploads-lockdown

# WebSocket ueber denselben Port/Host wie die App (/ws) an den ws-Container durchreichen - so braucht es
# nur EINE oeffentliche Adresse (Cloudflare Tunnel -> app:80), ohne zweiten Port. ProxyPassMatch mit ^/(ws)$ und Rueckverweis $1 (ohne Rueckverweis haengt Apache den Pfad doppelt an: /ws/ws),
# damit /ws_verify.php nicht versehentlich mit erfasst wird.
RUN { \
        echo 'ProxyPassMatch "^/(ws)$" "ws://ws:3001/$1"'; \
        echo 'ProxyTimeout 3600'; \
    } > /etc/apache2/conf-available/ws-proxy.conf \
    && a2enconf ws-proxy

# Allgemeine Sicherheits-Header + "die App-Seite selbst nie zwischenspeichern" (sonst
# koennte nach einem Update noch tagelang eine alte Version geladen werden - Handy-Browser
# sind dabei erfahrungsgemaess besonders hartnaeckig). Icons/Logo/Manifest duerfen ganz
# normal gecacht werden, die aendern sich praktisch nie.
RUN a2enmod headers \
    && { \
        echo '<IfModule mod_headers.c>'; \
        echo '    Header set X-Content-Type-Options "nosniff"'; \
        echo '    Header set X-Frame-Options "SAMEORIGIN"'; \
        echo '    Header set Referrer-Policy "same-origin"'; \
        echo '</IfModule>'; \
        echo '<FilesMatch "\.html$">'; \
        echo '    <IfModule mod_headers.c>'; \
        echo '        Header set Cache-Control "no-store, no-cache, must-revalidate, max-age=0"'; \
        echo '        Header set Pragma "no-cache"'; \
        echo '    </IfModule>'; \
        echo '</FilesMatch>'; \
    } > /etc/apache2/conf-available/security-headers.conf \
    && a2enconf security-headers

# Wichtig: der Build-Kontext ist jetzt das GESAMTE Projekt (siehe docker-compose.yml,
# "context: ." statt vorher "./api") - vorher wurde hier nur der api/-Ordner mitgebaut,
# wodurch die eigentliche Oberflaeche (public/index.html) im fertigen Container komplett
# fehlte und Apache mangels Startseite mit 403 geantwortet hat.
COPY public/ /var/www/html/
COPY api/ /var/www/html/
RUN mkdir -p /var/www/html/uploads && chown -R www-data:www-data /var/www/html/uploads

EXPOSE 80
