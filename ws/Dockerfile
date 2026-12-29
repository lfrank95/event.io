FROM node:20-alpine
WORKDIR /app
COPY server.js .
# Bewusst kein "npm install" noetig - der Dienst nutzt nur eingebaute Node-Module (siehe
# Kommentar in server.js), das haelt das Image klein und unabhaengig von externen Paketen.
EXPOSE 3001
CMD ["node", "server.js"]
