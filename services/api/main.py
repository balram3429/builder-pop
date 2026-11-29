from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from database import init_db
from routers.documents import router as documents_router
from routers.orders import router as orders_router
from routers.voice import router as voice_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="NEXUS Artisan Cafe — Autonomous Voice & ISL Engine",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(orders_router)
app.include_router(documents_router)
app.include_router(voice_router)


@app.get("/health")
def health_check():
    return {"status": "ok", "service": "nexus-cafe-api"}
