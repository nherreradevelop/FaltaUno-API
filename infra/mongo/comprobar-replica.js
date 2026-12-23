/* global rs, db, quit */
// Se ejecuta autenticado después de que el entrypoint creó el usuario raíz.
try {
  const estado = rs.status();
  if (estado.ok !== 1 || !db.hello().isWritablePrimary) quit(1);
} catch (error) {
  if (error.code !== 94) throw error;
  rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'mongo:27017' }] });
  quit(1);
}
