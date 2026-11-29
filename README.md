# Banco Cloud: frontend de la tercera evaluación

Angular 21.2 con login Keycloak mediante OpenID Connect / Authorization Code + PKCE. Mantiene la gestión de beneficios, clientes, categorías, inscripciones y comprobantes. Incorpora dos vistas ADMIN:

- **Analítica:** demanda por beneficio, catálogo sincronizado y eventos auditados, consultados cada cinco segundos.
- **Kafka:** brokers, tópicos, configuración, aumento de particiones, eliminación controlada, grupos, asignaciones, offsets y lag.

La autorización efectiva se aplica en BFF y microservicios; ocultar una vista no sustituye esos controles. Los tokens solo se envían a los destinos API permitidos.

## Comandos

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build
npm.cmd start
```

Portal local: http://localhost:4200. El proxy `/api` apunta al BFF en 8084. Los servicios y las cuentas locales se preparan desde el backend; no hay contraseñas en este repositorio.

Con el entorno completo disponible:

```powershell
node e2e/local-flow.mjs
node e2e/streaming-flow.mjs
node e2e/resilience-flow.mjs
node e2e/rebalance-flow.mjs
```

La prueba de resiliencia detiene temporalmente un broker y un ZooKeeper del proyecto local `banco-cloud-ev5-kafka`, y los reinicia al finalizar. No ejecutar contra infraestructura de producción. Capturas y resultados se guardan en `tmp/`, excluido de Git.

Documentación de ejecución, rúbrica y resultados: https://github.com/benjacoliqueos-alt/banco-cloud-backend/tree/evaluacion-3-kafka/documentacion

La configuración cloud debe ajustarse y verificarse para el laboratorio vigente antes de entregar. No se incluyen `node_modules`, compilados, secretos ni tokens.
