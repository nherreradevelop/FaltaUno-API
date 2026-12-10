import json, pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent
N = "$('Normalizar').item.json."
CRED_PG = {"postgres": {"id": "REEMPLAZAR_CRED_POSTGRES", "name": "Postgres EC2 faltauno"}}
CRED_SUPA = {"supabaseApi": {"id": "REEMPLAZAR_CON_ID_CREDENCIAL", "name": "Supabase faltauno"}}

def conn(target, idx=0):
    return {"node": target, "type": "main", "index": idx}

def pg(id_, name, query, repl, pos, always=False, on_error=True):
    n = {
        "parameters": {
            "operation": "executeQuery",
            "query": query,
            "options": {"queryReplacement": repl},
        },
        "id": id_, "name": name, "type": "n8n-nodes-base.postgres", "typeVersion": 2.6,
        "position": pos, "credentials": CRED_PG,
    }
    if on_error:
        n["onError"] = "continueErrorOutput"
    if always:
        n["alwaysOutputData"] = True
    return n

def supa_get(id_, name, pos):
    return {
        "parameters": {
            "resource": "row", "operation": "getAll", "tableId": "informe_pronostico",
            "returnAll": False, "limit": 1, "filterType": "manual", "matchType": "allFilters",
            "filters": {"conditions": [
                {"keyName": "modelo", "condition": "eq", "keyValue": "={{ " + N + "modelo }}"},
                {"keyName": "zona_lat", "condition": "eq", "keyValue": "={{ " + N + "zona_lat }}"},
                {"keyName": "zona_lng", "condition": "eq", "keyValue": "={{ " + N + "zona_lng }}"},
                {"keyName": "fecha", "condition": "eq", "keyValue": "={{ " + N + "fecha }}"},
                {"keyName": "franja", "condition": "eq", "keyValue": "={{ " + N + "franja }}"},
                {"keyName": "deporte_id", "condition": "eq", "keyValue": "={{ " + N + "deporte_id }}"},
            ]},
            "options": {},
        },
        "id": id_, "name": name, "type": "n8n-nodes-base.supabase", "typeVersion": 1,
        "position": pos, "alwaysOutputData": True, "credentials": CRED_SUPA,
    }

def supa_update(id_, name, pos):
    return {
        "parameters": {
            "resource": "row", "operation": "update", "tableId": "informe_pronostico",
            "filterType": "manual", "matchType": "allFilters",
            "filters": {"conditions": [
                {"keyName": "modelo", "condition": "eq", "keyValue": "={{ " + N + "modelo }}"},
                {"keyName": "zona_lat", "condition": "eq", "keyValue": "={{ " + N + "zona_lat }}"},
                {"keyName": "zona_lng", "condition": "eq", "keyValue": "={{ " + N + "zona_lng }}"},
                {"keyName": "fecha", "condition": "eq", "keyValue": "={{ " + N + "fecha }}"},
                {"keyName": "franja", "condition": "eq", "keyValue": "={{ " + N + "franja }}"},
                {"keyName": "deporte_id", "condition": "eq", "keyValue": "={{ " + N + "deporte_id }}"},
            ]},
            "dataToSend": "defineBelow",
            "fieldsUi": {"fieldValues": [
                {"fieldId": "resumen", "fieldValue": "={{ " + N + "resumen }}"},
                {"fieldId": "datos_ambientales", "fieldValue": "={{ JSON.stringify(" + N + "datos_ambientales) }}"},
                {"fieldId": "interpretacion_disponible", "fieldValue": "={{ " + N + "interpretacion_disponible }}"},
                {"fieldId": "hash_pronostico", "fieldValue": "={{ " + N + "hash_pronostico }}"},
            ]},
            "options": {},
        },
        "id": id_, "name": name, "type": "n8n-nodes-base.supabase", "typeVersion": 1,
        "position": pos, "credentials": CRED_SUPA,
    }

def supa_create(id_, name, pos):
    return {
        "parameters": {
            "resource": "row", "operation": "create", "tableId": "informe_pronostico",
            "dataToSend": "defineBelow",
            "fieldsUi": {"fieldValues": [
                {"fieldId": f, "fieldValue": "={{ " + ("JSON.stringify(" + N + "datos_ambientales)" if f == "datos_ambientales" else N + f) + " }}"}
                for f in ["zona", "fecha", "resumen", "datos_ambientales", "interpretacion_disponible", "deporte_id",
                          "modelo", "zona_lat", "zona_lng", "franja", "hash_pronostico"]
            ]},
            "options": {},
        },
        "id": id_, "name": name, "type": "n8n-nodes-base.supabase", "typeVersion": 1,
        "position": pos, "credentials": CRED_SUPA,
    }

def set_accion(id_, name, valor, pos):
    return {
        "parameters": {"assignments": {"assignments": [
            {"id": id_ + "-a", "name": "accion", "value": valor, "type": "string"}]},
            "includeOtherFields": True, "options": {}},
        "id": id_, "name": name, "type": "n8n-nodes-base.set", "typeVersion": 3.4, "position": pos,
    }

# Parámetros posicionales en orden: $1..$n
Q_BUSCAR = ("SELECT * FROM informe_pronostico "
            "WHERE modelo = $1 AND zona_lat = $2 AND zona_lng = $3 AND fecha = $4 AND franja = $5 AND deporte_id = $6 "
            "LIMIT 1;")
R_BUSCAR = f"={{{{ [{N}modelo, {N}zona_lat, {N}zona_lng, {N}fecha, {N}franja, {N}deporte_id] }}}}"

Q_CREAR = ("INSERT INTO informe_pronostico "
           "(zona, fecha, resumen, datos_ambientales, interpretacion_disponible, deporte_id, modelo, zona_lat, zona_lng, franja, hash_pronostico) "
           "VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11) RETURNING *;")
R_CREAR = (f"={{{{ [{N}zona, {N}fecha, {N}resumen, JSON.stringify({N}datos_ambientales), "
           f"{N}interpretacion_disponible, {N}deporte_id, {N}modelo, {N}zona_lat, {N}zona_lng, {N}franja, {N}hash_pronostico] }}}}")

Q_ACTUALIZAR = ("UPDATE informe_pronostico SET resumen = $1, datos_ambientales = $2::jsonb, "
                "interpretacion_disponible = $3, hash_pronostico = $4 "
                "WHERE modelo = $5 AND zona_lat = $6 AND zona_lng = $7 AND fecha = $8 AND franja = $9 AND deporte_id = $10 "
                "RETURNING *;")
R_ACTUALIZAR = (f"={{{{ [{N}resumen, JSON.stringify({N}datos_ambientales), {N}interpretacion_disponible, {N}hash_pronostico, "
                f"{N}modelo, {N}zona_lat, {N}zona_lng, {N}fecha, {N}franja, {N}deporte_id] }}}}")

nodes = [
    {"parameters": {}, "id": "a1", "name": "Entrada", "type": "n8n-nodes-base.executeWorkflowTrigger", "typeVersion": 1, "position": [0, 300]},
    {"parameters": {"mode": "runOnceForEachItem", "jsCode": open(OUT / "src" / "normalizar_a.js", encoding="utf-8").read()},
     "id": "a2", "name": "Normalizar", "type": "n8n-nodes-base.code", "typeVersion": 2, "position": [220, 300]},
    pg("a3", "PG Buscar existente", Q_BUSCAR, R_BUSCAR, [440, 300], always=True),
    supa_get("a4", "SUPA Buscar existente (fallback)", [440, 480]),
    {"parameters": {"conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose"},
                    "conditions": [{"id": "c1", "leftValue": "={{ $json.id }}", "rightValue": "",
                                    "operator": {"type": "string", "operation": "notEmpty", "singleValue": True}}],
                    "combinator": "and"}, "options": {}},
     "id": "a5", "name": "¿Existe?", "type": "n8n-nodes-base.if", "typeVersion": 2, "position": [660, 300]},
    {"parameters": {"conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose"},
                    "conditions": [
                        {"id": "c2", "leftValue": "={{ " + N + "action }}", "rightValue": "update",
                         "operator": {"type": "string", "operation": "equals"}},
                        {"id": "c3", "leftValue": "={{ " + N + "hash_pronostico }}", "rightValue": "={{ $json.hash_pronostico }}",
                         "operator": {"type": "string", "operation": "notEquals"}},
                        {"id": "c4", "leftValue": "={{ " + N + "hash_pronostico }}", "rightValue": "",
                         "operator": {"type": "string", "operation": "notEmpty", "singleValue": True}},
                    ], "combinator": "and"}, "options": {}},
     "id": "a6", "name": "¿Actualizar?", "type": "n8n-nodes-base.if", "typeVersion": 2, "position": [880, 200]},
    pg("a7", "PG Actualizar", Q_ACTUALIZAR, R_ACTUALIZAR, [1100, 120]),
    supa_update("a8", "SUPA Actualizar (fallback)", [1100, 260]),
    pg("a9", "PG Crear", Q_CREAR, R_CREAR, [880, 420]),
    supa_create("a10", "SUPA Crear (fallback)", [1100, 560]),
    set_accion("a11", "Marcar actualizado", "actualizado", [1320, 120]),
    set_accion("a12", "Marcar creado", "creado", [1320, 420]),
    set_accion("a13", "Marcar existente", "existente", [1100, 300]),
]

connections = {
    "Entrada": {"main": [[conn("Normalizar")]]},
    "Normalizar": {"main": [[conn("PG Buscar existente")]]},
    "PG Buscar existente": {"main": [[conn("¿Existe?")], [conn("SUPA Buscar existente (fallback)")]]},
    "SUPA Buscar existente (fallback)": {"main": [[conn("¿Existe?")]]},
    "¿Existe?": {"main": [[conn("¿Actualizar?")], [conn("PG Crear")]]},
    "¿Actualizar?": {"main": [[conn("PG Actualizar")], [conn("Marcar existente")]]},
    "PG Actualizar": {"main": [[conn("Marcar actualizado")], [conn("SUPA Actualizar (fallback)")]]},
    "SUPA Actualizar (fallback)": {"main": [[conn("Marcar actualizado")]]},
    "PG Crear": {"main": [[conn("Marcar creado")], [conn("SUPA Crear (fallback)")]]},
    "SUPA Crear (fallback)": {"main": [[conn("Marcar creado")]]},
}

wf = {
    "name": "FaltaUno - A núcleo upsert (Postgres primero, Supabase fallback)",
    "nodes": nodes,
    "connections": connections,
    "active": False,
    "settings": {"executionOrder": "v1"},
    "notes": "Igual que A, pero cada lectura y escritura intenta Postgres (EC2) primero. Si ese nodo falla, usa el nodo SUPA equivalente. La salida 'accion' no dice en qué base quedó; eso se ve en la ejecución de cada nodo.",
}
(OUT / "wf_a_pg_primero.json").write_text(json.dumps(wf, ensure_ascii=False, indent=2), encoding="utf-8")
print("OK wf_a_pg_primero.json", len(nodes), "nodos")
