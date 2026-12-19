# FaltaUno - despliegue en AWS con CloudFormation

`faltauno.cloudformation.yml` crea, en una cuenta de AWS vacía, todo lo necesario para publicar la API y la web:

- Red: VPC `10.0.0.0/16`, subred pública y privada, internet gateway y rutas.
- Security group: 80 y 443 abiertos a todos; SSH (22), Mailpit (8025) y n8n (5678) solo desde `IpParaAdministrar`.
- Instancia EC2 (Amazon Linux 2023, 30 GB) con Elastic IP.
- Al primer arranque, la instancia instala Docker, Compose, Buildx y 4 GB de swap, clona `FaltaUno-API` y `FaltaUno-Web` en la rama `RamaGit`, crea los `.env` a partir de los `.env.example` y de los parámetros, y levanta los contenedores.
- HTTPS con Caddy y certificados de Let's Encrypt (`~/caddy`), delante de la web (`DominioWeb`) y la API (`DominioApi`).
- pgAdmin queda apagado (`docker-compose.override.yml`). La app móvil no se despliega: el APK release ya trae su código y solo necesita la API.

## Antes de desplegar

1. Un par de claves EC2 en la cuenta y región donde se despliega (EC2 → Pares de claves). Su nombre va en `NombreParDeClaves`.
2. Tu IP pública (https://checkip.amazonaws.com) con `/32` en `IpParaAdministrar`.
3. Copiar `parametros.ejemplo.json` como `parametros.json` y completar los secretos. `parametros.json` no se sube al repositorio.

## Desplegar

```bash
aws cloudformation create-stack --region us-east-1 --stack-name faltauno --template-body file://infra/faltauno.cloudformation.yml --parameters file://infra/parametros.json
```

```bash
aws cloudformation wait stack-create-complete --region us-east-1 --stack-name faltauno
```

```bash
aws cloudformation describe-stacks --region us-east-1 --stack-name faltauno --query "Stacks[0].Outputs" --output table
```

Después de que el stack termina, la instancia sigue instalando entre 10 y 20 minutos. El progreso se ve con el comando de la salida `VerProgreso`; al final aparece `FaltaUno: instalacion terminada`.

## Después de desplegar

1. **DNS:** en el DNS Manager, cambiar los registros A de `DominioWeb` y `DominioApi` a la IP de la salida `IpPublica`. Caddy saca los certificados solo en cuanto los dominios apuntan a la instancia.
2. **Google Cloud Console:** si cambió el dominio, agregarlo en los orígenes autorizados del Client ID web y en las restricciones de la key de Maps.

## Borrar todo

```bash
aws cloudformation delete-stack --region us-east-1 --stack-name faltauno
```

Borra la instancia, su disco, la Elastic IP y la red. Los datos de la base local (si `BaseDatos` es `local`) se pierden; Supabase no se toca.

## A tener en cuenta

- Los secretos se pasan como parámetros `NoEcho`: no se muestran en la consola de CloudFormation, pero quedan en los datos de usuario de la instancia, que puede leer cualquiera con acceso a la cuenta.
- La instancia del stack es independiente de la que ya existe. Si se despliega en la misma cuenta, las dos cobran por separado.
