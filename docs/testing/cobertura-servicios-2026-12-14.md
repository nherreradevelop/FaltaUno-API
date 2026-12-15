# Cobertura de los servicios — 14/12/2026

Se agregaron 69 pruebas unitarias de los servicios financieros: 25 de Gastos (CU23–CU25) y 44 de Pagos (CU26, CU24/CU25). La suite completa habilitada pasó y el control de cobertura terminó con código de salida cero.

**Actualización del 15/12:** también se habilitaron y aprobaron las 118 integraciones del Docker local: 612 pruebas aprobadas y cero omitidas. La cobertura de líneas subió a 97,06%. Ver [ejecución completa](integracion-docker-2026-12-15.md).

## Resultado

| Métrica global de servicios |  Antes |          Después | Mínimo |
| --------------------------- | -----: | ---------------: | -----: |
| Líneas                      |    68% | 96,75% (626/647) |    70% |
| Sentencias                  | 65,15% | 95,75% (676/706) |    70% |
| Funciones                   | 62,41% | 91,94% (137/149) |    70% |
| Ramas                       | 47,79% | 93,24% (359/385) |    70% |

Gastos: 100% de líneas, sentencias y funciones; 98,66% de ramas. Pagos: 100% en las cuatro métricas. El alcance medido sigue siendo `src/modulos/**/*.servicio.ts`; no se cambiaron `collectCoverageFrom`, umbrales ni exclusiones para obtener estos resultados.

Jest: **494 pruebas aprobadas**, 118 de integración omitidas por no tener sus conexiones de prueba configuradas en esta ejecución. Suites: 39 aprobadas, 10 omitidas. Las pruebas nuevas se ejecutan también sin PostgreSQL, Redis, MongoDB ni Firebase.

Comando desde `api/`:

```powershell
npm run test:cobertura -- --runInBand --silent --coverageReporters=text --coverageReporters=json --coverageReporters=json-summary --coverageReporters=lcov
```

El resumen regenerado queda en `api/coverage/coverage-summary.json` y el informe navegable en `api/coverage/lcov-report/index.html` (artefactos ignorados por Git).

## Comportamiento probado

| Área                   | Flujos y verificaciones                                                                                                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CU23 — registrar gasto | Reparto exacto en centésimos, invitado pagador imputado a su responsable, destinatarios y confirmación durable. Validación de personas, actividad y plazo.                                      |
| CU24 — editar          | Autor y versión vigentes, cambios de datos y edición sin cambios. En pagos, conserva las partes y calcula el máximo excluyendo el pago anterior.                                                |
| CU25 — eliminar        | Baja con la versión revisada y recálculo. Rechaza registro eliminado, ajeno o modificado.                                                                                                       |
| CU26 — registrar pago  | Pago parcial/total por deudor o acreedor. Rechaza monto inválido o mayor a la deuda, deuda saldada, terceros, invitados y participantes sin cuenta.                                             |
| Consultas financieras  | Lista paginada, cursor corrupto, detalle y balances autorizados. Historial de pagos accesible solo a las partes y oculto al vencer su retención.                                                |
| Estado y plazo         | Programada, cancelada, archivada y límite exacto de catorce días. El milisegundo previo sigue admitiendo escritura.                                                                             |
| RNF-23 — reintentos    | Recupera la respuesta confirmada sin duplicar efectos ni avisos. Reordenar el reparto conserva la intención; cambiar los datos con la misma clave se rechaza.                                   |
| Errores y Observer     | Fallos de persistencia, balance, auditoría y commit no emiten eventos confirmados. Un fallo secundario de auditoría conserva el error original. Auditoría sin importes ni contenido financiero. |

Los dobles separan el repositorio transaccional del utilizado para auditar un fallo. Una consulta SQL no sustituida lanza un error, para impedir conexiones accidentales. Se ejecuta el servicio y el dominio reales; solo la persistencia y los observadores se sustituyen. La atomicidad SQL real continúa cubierta por las suites de integración existentes, que no fueron ejecutadas en esta medición.

## Archivos y validación

- `api/test/gastos.servicio.test.ts` y `api/test/pagos.servicio.test.ts`: casos nuevos.
- `api/test/dobles-finanzas.ts`: datos, repositorios sustituidos y límite de commit controlado.
- `GastosRepositorio.actividad`, `GastosRepositorio.operacion` y `PagosRepositorio.operacion`: se explicitaron los retornos anulables que ya producía `rows[0] ?? null`. Son anotaciones de tipos; el comportamiento de ejecución se conserva.

Pasaron ESLint y Prettier de los archivos modificados, la comprobación estricta de tipos de las pruebas nuevas y `npm run build` de la API. `git diff --check` pasó. No se accedió a datos compartidos ni se modificaron reglas de negocio.

La comprobación adicional de tipos de **todo** `api/tsconfig.json` detectó que algunas pruebas existentes de Actividades usaban `Response.json()` como objeto aunque está tipado `unknown`. Se tiparon esas respuestas con los DTO públicos de búsqueda, iniciadas y Mis actividades; las aserciones se conservaron. La comprobación general `tsc --noEmit -p api/tsconfig.json` también pasó después de ese ajuste.

Fuentes funcionales: fichas y decisiones de CU23–CU25 recogidas en `docs/plan-cu23-cu24-cu25-gastos.md`, ficha CU26 en `docs/fuentes/cu26-documento-usuario-2026-11-22.txt`, e implementación documentada en `docs/cu26-implementacion.md`.
