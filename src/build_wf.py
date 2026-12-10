import json, pathlib

BASE = pathlib.Path(__file__).resolve().parent
OUT = BASE.parent
read = lambda name: (BASE / name).read_text(encoding="utf-8")

CRED_GEMINI = {"googlePalmApi": {"id": "9t0v1pSmjXkOY8wG", "name": "Google Gemini"}}
CRED_SUPA = {"supabaseApi": {"id": "REEMPLAZAR_CON_ID_CREDENCIAL", "name": "Supabase faltauno"}}

def code(id_, name, js, pos, mode=None):
    p = {"jsCode": js}
    if mode:
        p["mode"] = mode
    return {"parameters": p, "id": id_, "name": name, "type": "n8n-nodes-base.code", "typeVersion": 2, "position": pos}

def main_conn(target, idx=0):
    return {"node": target, "type": "main", "index": idx}

# ---------- P: pronóstico por actividad (Open-Meteo + agente + upsert en A) ----------
p_nodes = [
    {"parameters": {}, "id": "p-1", "name": "Entrada", "type": "n8n-nodes-base.executeWorkflowTrigger", "typeVersion": 1, "position": [0, 300]},
    code("p-2", "Armar requests por deporte", read("p_armar_requests.js"), [220, 300]),
    {
        "parameters": {
            "url": "https://api.open-meteo.com/v1/forecast",
            "sendQuery": True,
            "queryParameters": {"parameters": [
                {"name": "latitude", "value": "={{ $json.latitud }}"},
                {"name": "longitude", "value": "={{ $json.longitud }}"},
                {"name": "hourly", "value": "={{ $json.climaHourly }}"},
                {"name": "start_date", "value": "={{ $json.fecha }}"},
                {"name": "end_date", "value": "={{ $json.fecha }}"},
                {"name": "timezone", "value": "={{ $json.zonaHoraria }}"},
                {"name": "wind_speed_unit", "value": "={{ $json.unidadViento }}"},
            ]},
            "options": {},
        },
        "id": "p-3", "name": "Open-Meteo Clima", "type": "n8n-nodes-base.httpRequest", "typeVersion": 4.2, "position": [440, 300],
    },
    {
        "parameters": {"conditions": {
            "options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict", "version": 2},
            "conditions": [{"id": "p-c1", "leftValue": "={{ $('Armar requests por deporte').item.json.usaMarine }}", "rightValue": "",
                            "operator": {"type": "boolean", "operation": "true", "singleValue": True}}],
            "combinator": "and"}, "options": {}},
        "id": "p-4", "name": "¿Necesita datos del mar?", "type": "n8n-nodes-base.if", "typeVersion": 2.2, "position": [660, 300],
    },
    {
        "parameters": {
            "url": "https://marine-api.open-meteo.com/v1/marine",
            "sendQuery": True,
            "queryParameters": {"parameters": [
                {"name": "latitude", "value": "={{ $('Armar requests por deporte').item.json.latitud }}"},
                {"name": "longitude", "value": "={{ $('Armar requests por deporte').item.json.longitud }}"},
                {"name": "hourly", "value": "={{ $('Armar requests por deporte').item.json.marineHourly }}"},
                {"name": "start_date", "value": "={{ $('Armar requests por deporte').item.json.fecha }}"},
                {"name": "end_date", "value": "={{ $('Armar requests por deporte').item.json.fecha }}"},
                {"name": "timezone", "value": "={{ $('Armar requests por deporte').item.json.zonaHoraria }}"},
                {"name": "cell_selection", "value": "sea"},
            ]},
            "options": {},
        },
        "id": "p-5", "name": "Open-Meteo Marine", "type": "n8n-nodes-base.httpRequest", "typeVersion": 4.2, "position": [880, 120],
    },
    code("p-6", "Variables para el agente", read("p_variables.js"), [1100, 300]),
    {
        "parameters": {"promptType": "define", "text": "={{ $json.contexto }}",
                       "options": {"systemMessage": read("p_system_prompt.txt")}},
        "type": "@n8n/n8n-nodes-langchain.agent", "typeVersion": 3.1, "position": [1320, 300], "id": "p-7", "name": "AI Agent",
    },
    {
        "parameters": {"modelName": "models/gemini-3.1-flash-lite", "options": {"temperature": 0.7}},
        "type": "@n8n/n8n-nodes-langchain.lmChatGoogleGemini", "typeVersion": 1.2, "position": [1290, 480],
        "id": "p-8", "name": "Google Gemini Chat Model", "credentials": CRED_GEMINI,
    },
    code("p-9", "Armar informe", read("armar_informe_p.js"), [1540, 300], mode="runOnceForEachItem"),
    {
        "parameters": {"workflowId": {"__rl": True, "value": "REEMPLAZAR_ID_WF_A", "mode": "id"},
                       "workflowInputs": {"mappingMode": "autoMapInputData", "value": {}}, "options": {}},
        "id": "p-10", "name": "Ejecutar A (upsert)", "type": "n8n-nodes-base.executeWorkflow", "typeVersion": 1.2, "position": [1760, 300],
    },
]
p_conn = {
    "Entrada": {"main": [[main_conn("Armar requests por deporte")]]},
    "Armar requests por deporte": {"main": [[main_conn("Open-Meteo Clima")]]},
    "Open-Meteo Clima": {"main": [[main_conn("¿Necesita datos del mar?")]]},
    "¿Necesita datos del mar?": {"main": [[main_conn("Open-Meteo Marine")], [main_conn("Variables para el agente")]]},
    "Open-Meteo Marine": {"main": [[main_conn("Variables para el agente")]]},
    "Variables para el agente": {"main": [[main_conn("AI Agent")]]},
    "Google Gemini Chat Model": {"ai_languageModel": [[main_conn("AI Agent")]]},
    "AI Agent": {"main": [[main_conn("Armar informe")]]},
    "Armar informe": {"main": [[main_conn("Ejecutar A (upsert)")]]},
}
p_conn["Armar informe"] = {"main": [[main_conn("Ejecutar A (upsert)")]]}
p_wf = {"name": "FaltaUno - P pronóstico por actividad", "nodes": p_nodes, "connections": p_conn, "active": False,
        "settings": {"executionOrder": "v1"},
        "notes": "Pipeline: Open-Meteo (clima y mar) -> variables -> AI Agent (texto) -> Armar informe -> A (upsert). Entrada: {action, deporte, latitud, longitud, fechaHoraInicio}."}
# Nota: el nodo de Armar informe lo ejecuta P (runOnceForEachItem). El nombre de la rama de Armar informe usa la clave "Armar informe".
# Corrige el nombre del nodo Code de Armar informe (mismo nombre en connections).
p_nodes[-2]["name"] = "Armar informe"

# ---------- B: webhook del back -> P ----------
b_nodes = [
    {"parameters": {"httpMethod": "POST", "path": "pronostico", "responseMode": "responseNode", "options": {}},
     "id": "b-1", "name": "Webhook back", "type": "n8n-nodes-base.webhook", "typeVersion": 2, "position": [0, 300], "webhookId": "REEMPLAZAR-UUID-WEBHOOK"},
    {"parameters": {"workflowId": {"__rl": True, "value": "REEMPLAZAR_ID_WF_P", "mode": "id"},
                    "workflowInputs": {"mappingMode": "autoMapInputData", "value": {}}, "options": {}},
     "id": "b-2", "name": "Ejecutar P (pronóstico)", "type": "n8n-nodes-base.executeWorkflow", "typeVersion": 1.2, "position": [240, 300]},
    {"parameters": {"respondWith": "allIncomingItems", "options": {}},
     "id": "b-3", "name": "Responder al back", "type": "n8n-nodes-base.respondToWebhook", "typeVersion": 1.1, "position": [480, 300]},
]
b_conn = {
    "Webhook back": {"main": [[main_conn("Ejecutar P (pronóstico)")]]},
    "Ejecutar P (pronóstico)": {"main": [[main_conn("Responder al back")]]},
}
b_wf = {"name": "FaltaUno - B webhook back (pronóstico de actividad)", "nodes": b_nodes, "connections": b_conn, "active": False,
        "settings": {"executionOrder": "v1"},
        "notes": "Recibe el body del back: {action: create|update, deporte, latitud, longitud, fechaHoraInicio}. Como el nodo Webhook pasa el body dentro de $json.body, P lo lee automáticamente. Devuelve la fila de A con accion creado|actualizado|existente."}

# ---------- C: schedule 12h -> combinaciones -> P ----------
c_nodes = [
    {"parameters": {"rule": {"interval": [{"field": "hours", "hoursInterval": 12}]}},
     "id": "c-1", "name": "Cada 12h", "type": "n8n-nodes-base.scheduleTrigger", "typeVersion": 1.2, "position": [0, 300]},
    code("c-2", "Combinaciones a refrescar", read("combinaciones_c.js"), [220, 300], mode="runOnceForAllItems"),
    {"parameters": {"workflowId": {"__rl": True, "value": "REEMPLAZAR_ID_WF_P", "mode": "id"},
                    "workflowInputs": {"mappingMode": "autoMapInputData", "value": {}}, "options": {}},
     "id": "c-3", "name": "Ejecutar P (update)", "type": "n8n-nodes-base.executeWorkflow", "typeVersion": 1.2, "position": [440, 300]},
]
c_conn = {
    "Cada 12h": {"main": [[main_conn("Combinaciones a refrescar")]]},
    "Combinaciones a refrescar": {"main": [[main_conn("Ejecutar P (update)")]]},
}
c_wf = {"name": "FaltaUno - C schedule 12h (refresco de pronósticos)", "nodes": c_nodes, "connections": c_conn, "active": False,
        "settings": {"executionOrder": "v1"},
        "notes": "Cada 12h arma zona x deporte x 3 días x 3 franjas y ejecuta P con action=update. A solo escribe cuando cambia hash_pronostico. Completar ZONAS en el nodo Combinaciones."}

for name, wf in [("wf_p_pronostico_actividad.json", p_wf), ("wf_b_webhook_back.json", b_wf), ("wf_c_schedule_12h.json", c_wf)]:
    (OUT / name).write_text(json.dumps(wf, ensure_ascii=False, indent=2), encoding="utf-8")
    print("OK", name, len(wf["nodes"]), "nodos")
