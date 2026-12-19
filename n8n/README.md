# Flujos de n8n

Acá se guardan los flujos de n8n exportados en JSON, para versionarlos en Git y compartirlos con el equipo.
La carpeta está montada en el contenedor de n8n como `/home/node/flujos` (ver `docker-compose.yml`).

## n8n compartido (base en Supabase)

El equipo usa **una sola base de n8n**: el schema `n8n` del proyecto de Supabase. Así, quien levante n8n ve los mismos flujos, credenciales y usuario.

### Configuración (una vez por persona)

1. Copiá `n8n/.env.example` como `n8n/.env` y completalo con los datos del gestor de contraseñas (host del pooler, contraseña de la base y `N8N_ENCRYPTION_KEY`).
2. Levantá solo n8n: `docker compose up -d n8n`.
3. Entrá a http://localhost:5678 con el usuario compartido del equipo.

Sin `n8n/.env`, n8n usa su base local (volumen `n8n_data`) y no ves los flujos del equipo.

### Uso diario

1. **Avisá en el grupo antes de levantarlo: una sola instancia a la vez.** Dos n8n contra la misma base duplican las ejecuciones programadas y se pisan los cambios.
2. `git pull` y `docker compose up -d n8n`.
3. Si otro necesita entrar mientras tanto, abrí un túnel y pasá la URL que muestra:
   ```bash
   cloudflared tunnel --url http://localhost:5678
   ```
4. Al terminar: `npm run n8n:exportar`, commit, `docker compose stop n8n` y avisá en el grupo.

Mientras se desarrolla, los flujos con **Schedule Trigger** quedan desactivados (consumen el cupo gratuito de las APIs).

## Exportar (después de modificar un flujo en tu n8n)

```bash
npm run n8n:exportar
```

Escribe un archivo `.json` por flujo en esta carpeta. Revisá los cambios con `git diff` y hacé commit.

## Importar (después de un `git pull` con flujos nuevos o modificados)

```bash
npm run n8n:importar
```

Carga en tu n8n los flujos de esta carpeta. Si un flujo ya existe (mismo id), se reemplaza.

## Reglas

- **Un responsable por flujo.** n8n no permite editar un mismo flujo entre varios a la vez, y unir dos versiones del mismo JSON a mano es muy incómodo.
- **Las credenciales no van al repositorio** (claves de APIs de clima, del modelo de IA, etc.). Con la base compartida ya están cargadas para todos; si alguien exporta credenciales, el `.gitignore` ignora los archivos `*creds*.json` y `*credentials*.json` de esta carpeta.
- Exportá siempre antes de hacer commit, para que el JSON del repositorio coincida con lo que probaste.
