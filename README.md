# Plata Amigos

App web (PWA) para llevar las cuentas de plata entre dos amigos, en COP.
PHP + MySQL, sin dependencias. Funciona en Hostinger Premium Web Hosting.

## Cómo funciona
- Cada amistad es una billetera de dos personas.
- Quien puso la plata registra el movimiento: **Yo puse plata** (presté, pagué por él, o le pagué lo que le debía) o **Me pagó**.
- El saldo siempre se calcula desde los movimientos.
- Solo quien registró un movimiento puede editarlo o eliminarlo; el otro ve la marca "editado"/"eliminado" y el historial con los valores anteriores.
- Para sumar un amigo: "Invitar a un amigo" genera un link de un solo uso.

## Instalar en Hostinger
1. hPanel > Bases de datos > crea una base MySQL y un usuario. Anota nombre, usuario y contraseña.
2. hPanel > phpMyAdmin > importa `schema.sql`.
3. Sube estos archivos a `public_html` (Administrador de archivos o Git de hPanel): `index.html`, `app.js`, `style.css`, `api.php`, `sw.js`, `manifest.json`, `.htaccess`, carpeta `icons/`.
4. En `public_html` copia `config.sample.php` como `config.php` y pon los datos de la base.
5. Abre tu dominio, toca **Crear cuenta** (la primera cuenta no necesita invitación). Después solo se registra quien tenga un link.
6. Activa SSL gratis en hPanel (el `.htaccess` fuerza HTTPS).

Si despliegas con Git de hPanel, `config.php` no está en el repo (está en `.gitignore`): créalo una vez en el servidor.

## En el iPhone
Abre la URL en Safari > Compartir > **Añadir a pantalla de inicio**. Se abre como app.

## Probar localmente
```bash
cp config.sample.php config.php   # edita con tu MySQL local
php -S 127.0.0.1:8080
```
