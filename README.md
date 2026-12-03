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
3. Sube estos archivos a `public_html` (Administrador de archivos o Git de hPanel): `index.html`, `app.js`, `bg.js`, `style.css`, `api.php`, `push.php`, `sw.js`, `manifest.json`, `.htaccess`, carpeta `icons/`.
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

## Avisos push
Cuando alguien agrega, edita o elimina un movimiento, la otra persona recibe una notificación con el monto y el saldo.

- Las tablas `push_subscriptions` y `app_settings` se crean solas al activar los avisos por primera vez (también están en `schema.sql`). Las claves VAPID se generan solas y se guardan en la base.
- Requiere HTTPS y las extensiones PHP `openssl` y `curl` (Hostinger las trae).
- **iPhone:** solo con la app instalada en la pantalla de inicio (iOS 16.4 o superior). Safari > Compartir > Añadir a pantalla de inicio, abrirla desde el ícono, tocar la campana y "Activar avisos".
- **Escritorio / Android:** Chrome, Edge o Firefox. Tocar la campana > "Activar avisos" > Permitir.
- En la misma hoja hay un botón "Enviarme un aviso de prueba". Si falla, muestra el código de respuesta del servicio de avisos (201 = bien; 403 o 400 = problema con las claves; 0 = el hosting no puede salir a internet).
