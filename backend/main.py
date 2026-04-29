from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
import asyncio
import os
import logging
from .services import monitor

app = FastAPI(title="Real-Time Process Monitoring Dashboard")

# Configure CORS if needed (good practice for dashboards)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Active websocket connections
class ConnectionManager:
    def __init__(self):
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: dict):
        for connection in self.active_connections:
            try:
                await connection.send_json(message)
            except Exception as e:
                logging.error(f"Error sending message to a client: {e}")
                self.disconnect(connection)

manager = ConnectionManager()

# Background task for System Metrics (every 2 seconds)
async def broadcast_system_metrics():
    while True:
        if manager.active_connections:
            # We use to_thread because monitor.get_system_metrics uses interval=0.5 which blocks
            data = await asyncio.to_thread(monitor.get_system_metrics)
            message = {
                "type": "system",
                "data": data
            }
            await manager.broadcast(message)
        await asyncio.sleep(1.5) # + 0.5s interval = 2s total

# Background task for Process List (every 5 seconds)
async def broadcast_processes():
    while True:
        if manager.active_connections:
            # Process list fetching can take a moment, offload to thread
            data = await asyncio.to_thread(monitor.get_process_list)
            message = {
                "type": "processes",
                "data": data
            }
            await manager.broadcast(message)
        await asyncio.sleep(5)

@app.on_event("startup")
async def startup_event():
    # Start the background broadcasting tasks
    asyncio.create_task(broadcast_system_metrics())
    asyncio.create_task(broadcast_processes())

# REST API Endpoints

@app.get("/api/system")
async def api_get_system():
    return monitor.get_system_metrics()

@app.get("/api/processes")
async def api_get_processes():
    return monitor.get_process_list()

@app.get("/api/top")
async def api_get_top():
    return monitor.get_top_processes(5)

@app.post("/api/kill/{pid}")
async def api_kill_process(pid: int):
    result = monitor.kill_process(pid)
    if result["success"]:
        return JSONResponse(status_code=200, content=result)
    else:
        return JSONResponse(status_code=400, content=result)

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        # Immediately send the first set of data so the UI populates fast
        sys_data = await asyncio.to_thread(monitor.get_system_metrics)
        await websocket.send_json({"type": "system", "data": sys_data})
        
        proc_data = await asyncio.to_thread(monitor.get_process_list)
        await websocket.send_json({"type": "processes", "data": proc_data})
        
        while True:
            # Keep connection open, client might send commands in the future
            data = await websocket.receive_text()
            # We don't process incoming messages yet, but we could handle 'refresh' commands here
    except WebSocketDisconnect:
        manager.disconnect(websocket)

# Mount the frontend directory to serve static files
frontend_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "frontend")
if os.path.exists(frontend_dir):
    app.mount("/", StaticFiles(directory=frontend_dir, html=True), name="frontend")
else:
    print(f"Warning: Frontend directory not found at {frontend_dir}")
