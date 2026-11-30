import { useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Container,
  FormControl,
  FormHelperText,
  Link,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useAuth } from 'src/contexts/auth-context';

const LoginPage = () => {
  const navigate = useNavigate();
  const { login, isLoading, error: authError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [localError, setLocalError] = useState('');
  const [info, setInfo] = useState('');

  const validateForm = () => {
    const newErrors = {};

    if (!email) {
      newErrors.email = 'El email es requerido';
    } else if (!/\S+@\S+\.\S+/.test(email)) {
      newErrors.email = 'El email no es válido';
    }

    if (!password) {
      newErrors.password = 'La contraseña es requerida';
    } else if (password.length < 6) {
      newErrors.password = 'La contraseña debe tener al menos 6 caracteres';
    }

    return newErrors;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLocalError('');
    const formErrors = validateForm();

    if (Object.keys(formErrors).length > 0) {
      setErrors(formErrors);
      return;
    }

    setErrors({});
    const result = await login(email, password);

    if (result.success) {
      navigate('/');
    } else {
      setLocalError(result.error || 'Error al iniciar sesión');
    }
  };

  return (
    <>
      <Helmet>
        <title>Iniciar sesión | IUSASOL</title>
      </Helmet>
      <Box
        sx={{
          backgroundColor: 'background.paper',
          display: 'flex',
          flexDirection: 'column',
          minHeight: '100vh',
          alignItems: 'center',
          justifyContent: 'center',
          py: 3,
          px: 2,
        }}
      >
        <Container maxWidth="sm">
          <Card
            elevation={3}
            sx={{
              borderRadius: 2,
            }}
          >
            <CardContent
              sx={{
                p: 4,
              }}
            >
              <Box
                sx={{
                  textAlign: 'center',
                  mb: 3,
                }}
              >
                <Typography variant="h3" gutterBottom>
                  Bienvenido
                </Typography>
                <Typography
                  color="textSecondary"
                  sx={{ mt: 1 }}
                >
                  Inicia sesión en tu cuenta para continuar
                </Typography>
              </Box>

              {localError || authError ? (
                <Alert severity="error" sx={{ mb: 2 }}>
                  {localError || authError}
                </Alert>
              ) : null}
              {info && !localError ? (
                <Alert severity="info" sx={{ mb: 2 }} onClose={() => setInfo('')}>
                  {info}
                </Alert>
              ) : null}

              <form onSubmit={handleSubmit}>
                <Stack spacing={2}>
                  <FormControl fullWidth>
                    <TextField
                      fullWidth
                      label="Email"
                      name="email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      error={!!errors.email}
                      disabled={isLoading}
                    />
                    {errors.email && (
                      <FormHelperText error>{errors.email}</FormHelperText>
                    )}
                  </FormControl>

                  <FormControl fullWidth>
                    <TextField
                      fullWidth
                      label="Contraseña"
                      name="password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      error={!!errors.password}
                      disabled={isLoading}
                    />
                    {errors.password && (
                      <FormHelperText error>{errors.password}</FormHelperText>
                    )}
                  </FormControl>

                  <Button
                    fullWidth
                    size="large"
                    type="submit"
                    variant="contained"
                    disabled={isLoading}
                    sx={{ py: 1.5 }}
                  >
                    {isLoading ? (
                      <CircularProgress size={24} color="inherit" />
                    ) : (
                      'Iniciar Sesión'
                    )}
                  </Button>
                </Stack>
              </form>

              <Box sx={{ mt: 3, textAlign: 'center' }}>
                <Typography variant="body2" color="textSecondary">
                  ¿No tienes cuenta?{' '}
                  <Link
                    component="button"
                    type="button"
                    underline="hover"
                    sx={{ color: 'primary.main', fontWeight: 600 }}
                    onClick={() => navigate('/signup')}
                  >
                    Regístrate aquí
                  </Link>
                </Typography>
                <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
                  <Link
                    component="button"
                    type="button"
                    underline="hover"
                    sx={{ color: 'text.secondary' }}
                    onClick={() =>
                      setInfo('Para restablecer tu contraseña contacta al administrador del sistema.')
                    }
                  >
                    ¿Olvidaste tu contraseña?
                  </Link>
                </Typography>
              </Box>
            </CardContent>
          </Card>

          <Box sx={{ mt: 2, textAlign: 'center' }}>
            <Typography variant="caption" color="textSecondary">
              Sistema de Monitoreo IUSASOL · Acceso restringido
            </Typography>
          </Box>
        </Container>
      </Box>
    </>
  );
};

export default LoginPage;
