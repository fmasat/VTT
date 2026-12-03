# Publicar el VTT en internet

Hoy el VTT corre en la red local. Esta guía deja todo listo para cuando quieras abrirlo a internet. Nada de esto hace falta para jugar en casa.

## Qué cambia al publicarlo
- **HTTPS obligatorio.** Sin HTTPS la contraseña y la cookie de sesión viajan sin cifrar.
- **Proxy inverso** delante del VTT (Caddy en el ejemplo): termina el HTTPS y le pasa al VTT la IP real del cliente.
- **Variables**: `VTT_TRUST_PROXY=1` (los límites por IP usan la IP real, no la del proxy) y `VTT_SECURE_COOKIES=1` (cookie solo por HTTPS + HSTS).
- **Backups fuera del servidor**: copiá `/data/backups` (volumen de Docker) a otro lado periódicamente.

## Opción A: Docker Compose con Caddy (recomendada)
Requisitos: un servidor con Docker, un dominio con el DNS apuntando a ese servidor, puertos 80 y 443 abiertos.

1. Editá `deploy/Caddyfile` y cambiá `vtt.example.com` por tu dominio.
2. Creá un archivo `.env` junto a `docker-compose.yml`:
   ```
   VTT_TRUST_PROXY=1
   VTT_SECURE_COOKIES=1
   ```
3. Quitá la sección `ports: - "3000:3000"` del servicio `vtt` para que solo se llegue por Caddy.
4. `docker compose --profile online up -d --build`
5. Entrá a `https://tu-dominio` y registrá el primer usuario (el primero hereda los documentos previos al login).

Los datos quedan en el volumen `vtt-data` (`/data/vtt.sqlite`, `/data/assets`, `/data/backups`).

## Opción B: sin Docker
1. Node 22 en el servidor, `npm ci`, y el servicio con `npm start` (systemd, pm2 o similar).
2. Un proxy con HTTPS (Caddy, Nginx + certbot) hacia `127.0.0.1:3000`, **sin búfer para SSE** (en Nginx: `proxy_buffering off;` en `/api/combats/`). En Caddy ver `deploy/Caddyfile`.
3. `HOST=127.0.0.1 VTT_TRUST_PROXY=1 VTT_SECURE_COOKIES=1 npm start`.

## Mover una campaña de la PC al servidor
En la PC: campaña → Exportar. En el servidor: Inicio → Importar campaña. Los usuarios no viajan: cada jugador se registra de nuevo y toma su personaje (los de jugadores quedan como pregenerados).

## Antes de abrirlo a gente de afuera
- Revisar la licencia del contenido de Massif (`data/lancer` es de uso privado) y del arte de tokens.
- Cambiar los límites si hace falta (`apps/server/src/app.ts`: 1500 solicitudes/min por IP, 10 registros/hora, 10 importaciones/10 min).
- Tener una copia de los backups fuera del servidor.
- Activar la verificación en dos pasos al menos en la cuenta del GM (*Tu cuenta*).

## Limitaciones de esta arquitectura
Una sola instancia: el tiempo real (SSE) y los límites viven en la memoria del proceso. Para varias instancias está prevista la migración a Supabase/Postgres (fuera de estas tandas).
