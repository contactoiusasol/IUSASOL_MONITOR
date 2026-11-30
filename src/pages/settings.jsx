import { Helmet } from 'react-helmet-async';
import {
  Avatar,
  Box,
  Card,
  Chip,
  Container,
  Divider,
  List,
  ListItem,
  ListItemText,
  Stack,
  Typography
} from '@mui/material';
import { useAuth } from 'src/contexts/auth-context';

/**
 * Cuenta: muestra los datos reales de la sesion (correo y rol).
 * Es una pagina de solo lectura; el alta/baja de usuarios se hace
 * directamente en Supabase.
 */
const SettingsPage = () => {
  const { user, role } = useAuth();

  const correo = user?.email || '—';
  const nombre =
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    correo.split('@')[0] ||
    'Usuario';
  const iniciales = nombre
    .split(' ')
    .map((p) => p.charAt(0))
    .slice(0, 2)
    .join('')
    .toUpperCase();
  const rolLabel = role === 'admin' ? 'Administrador' : 'Usuario';

  return (
    <>
      <Helmet>
        <title>Cuenta | IUSASOL</title>
      </Helmet>
      <Box sx={{ flexGrow: 1, py: 8 }}>
        <Container maxWidth="md">
          <Stack spacing={3}>
            <Typography variant="h4">Mi cuenta</Typography>

            <Card sx={{ p: 3 }}>
              <Stack direction="row" spacing={3} alignItems="center" sx={{ mb: 2 }}>
                <Avatar sx={{ width: 64, height: 64, bgcolor: 'primary.main' }}>
                  {iniciales}
                </Avatar>
                <Box>
                  <Typography variant="h6">{nombre}</Typography>
                  <Typography color="text.secondary" variant="body2">
                    {correo}
                  </Typography>
                </Box>
                <Chip
                  label={rolLabel}
                  color={role === 'admin' ? 'primary' : 'default'}
                  sx={{ ml: 'auto' }}
                />
              </Stack>

              <Divider sx={{ my: 2 }} />

              <List disablePadding>
                <ListItem disableGutters>
                  <ListItemText
                    primary="Rol"
                    secondary={
                      role === 'admin'
                        ? 'Acceso total, incluido el Listado SFV.'
                        : 'Acceso general; el Listado SFV es solo administradores.'
                    }
                  />
                </ListItem>
                <ListItem disableGutters>
                  <ListItemText
                    primary="Correo electrónico"
                    secondary={correo}
                  />
                </ListItem>
                <ListItem disableGutters>
                  <ListItemText
                    primary="Cambiar contraseña"
                    secondary="Contacta al administrador del sistema para restablecerla."
                  />
                </ListItem>
              </List>
            </Card>
          </Stack>
        </Container>
      </Box>
    </>
  );
};

export default SettingsPage;