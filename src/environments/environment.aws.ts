// Despliegue EP3. Recompilar si cambia el dominio publico.
export const environment = {
  apiBase: '/api',
  keycloakUrl: 'https://auth.18-232-96-64.sslip.io',
  realm: 'banco-cloud',
  clientId: 'banco-cloud-frontend',
  audience: 'banco-cloud-api',
} as const;
