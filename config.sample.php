<?php
// Copia este archivo como config.php y completa los datos de tu base MySQL
// (hPanel > Bases de datos > Administración de MySQL).
return [
  // Normalmente 'localhost'. Si no conecta, usa el Host que muestra hPanel (ej. srv1234.hstgr.io).
  'db_host' => 'localhost',
  'db_name' => 'u123456789_plata',
  'db_user' => 'u123456789_plata',
  'db_pass' => 'CAMBIAR',
  // Si es true, solo se permite registrarse con un link de invitación
  // (el primer usuario siempre puede registrarse).
  'invite_only' => true,
  // Poner en true solo para diagnosticar errores de conexión; luego volver a false.
  'debug' => false,
];
