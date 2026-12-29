# event.org - alles in einem Container: MariaDB, Apache/PHP, WebSocket-Relay, DAV-Sync und Backup.
# Debian 13 liefert MariaDB 11.8 LTS, PHP 8.4 und Node 20 aus einer Hand inkl. Sicherheitsupdates.
ARG BASE=debian:trixie-slim
FROM ${BASE}

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        mariadb-server mariadb-client apache2 libapache2-mod-php php-cli php-mysql php-curl php-xml php-mbstring \
        nodejs supervisor ca-certificates curl tzdata \
    && rm -rf /var/lib/apt/lists/* /var/lib/mysql/* /var/www/html/* \
    && a2enmod -q rewrite headers proxy proxy_http proxy_wstunnel \
    && a2dissite -q 000-default

COPY docker/apache.conf /etc/apache2/sites-enabled/eventorg.conf
COPY docker/php.ini /usr/local/etc/eventorg-php.ini
COPY docker/mariadb.cnf /etc/mysql/mariadb.conf.d/99-eventorg.cnf
COPY docker/supervisord.conf /etc/supervisor/eventorg.conf
COPY docker/entrypoint.sh docker/backup.sh docker/restore.sh /usr/local/bin/
COPY db/schema.sql ws/server.js migration /opt/eventorg/
COPY VERSION /opt/eventorg/VERSION
COPY public/ api/ /var/www/html/
RUN chmod +x /usr/local/bin/*.sh \
    && ln -s /usr/local/bin/backup.sh /usr/local/bin/backup && ln -s /usr/local/bin/restore.sh /usr/local/bin/restore \
    && for d in /etc/php/*/*/conf.d; do ln -s /usr/local/etc/eventorg-php.ini "$d/99-eventorg.ini"; done

# Feste interne Werte (alles laeuft im selben Container) - als ENV, damit sie auch bei "docker exec" gelten
ENV DB_SOCKET=/run/mysqld/mysqld.sock DB_NAME=kanban DB_USER=www-data UPLOADS_DIR=/config/uploads \
    WS_INTERNAL_URL=http://127.0.0.1:3001 WS_HOST=127.0.0.1 APP_INTERNAL_URL=http://127.0.0.1

# Alles Dauerhafte (Datenbank, Uploads, Schluessel, Sitzungen) liegt in /config, Sicherungen in /backups
VOLUME /config
EXPOSE 80
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD curl -fsS http://127.0.0.1/health.php || exit 1
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
