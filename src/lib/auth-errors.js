/**
 * Traduce los mensajes crudos de Supabase (en inglés / técnicos) a
 * mensajes amigables en español para mostrar al usuario.
 */

const MAPA = {
  'Invalid login credentials': 'Correo o contraseña incorrectos.',
  'Email not confirmed': 'Debes confirmar tu correo antes de entrar.',
  'User already registered': 'Ya existe una cuenta con ese correo.',
  'Password should be at least 6 characters': 'La contraseña debe tener al menos 6 caracteres.',
  'Signup is disabled': 'El registro de usuarios está deshabilitado.',
  'Email address is invalid': 'El correo electrónico no es válido.',
  'Unable to validate email address: invalid format': 'El correo electrónico no es válido.',
  'Token has expired': 'La sesión expiró. Vuelve a iniciar sesión.',
  'Invalid Refresh Token': 'La sesión expiró. Vuelve a iniciar sesión.',
  'Refresh Token Not Found': 'La sesión expiró. Vuelve a iniciar sesión.',
  'Database error querying schema': 'Error al consultar la base de datos.',
  'Failed to fetch': 'Sin conexión con el servidor. Verifica tu red.'
};

/** Traduce el mensaje crudo de Supabase a español.
 *  @param {string} [mensaje]
 *  @returns {string} */
export function mensajeAuth(mensaje) {
  if (!mensaje) return 'Ocurrió un error. Inténtalo de nuevo.';
  const clave = Object.keys(MAPA).find((k) =>
    String(mensaje).toLowerCase().includes(k.toLowerCase())
  );
  if (clave) return MAPA[clave];
  // Mensajes tecnicos largos o con hashes: mejor uno genérico que texto crudo
  if (String(mensaje).length > 120 || /[a-f0-9-]{20,}/i.test(String(mensaje))) {
    return 'Ocurrió un error. Inténtalo de nuevo.';
  }
  return String(mensaje);
}