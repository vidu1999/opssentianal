"""FastAPI entrypoint for OpsSentinel AI Investigation Engine."""
from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .ollama_client import OllamaClient
from .orchestrator import MultiAgentInvestigationOrchestrator
from .schemas import IncidentEvidenceBundle, InvestigationReportOutput

app = FastAPI(
    title="OpsSentinel AI Investigation Engine",
    description="Multi-Agent Evidence-Grounded Root Cause Analysis & Controlled Remediation Advisor",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

ollama_client = OllamaClient()
orchestrator = MultiAgentInvestigationOrchestrator(ollama_client=ollama_client)


@app.get("/health")
async def health() -> dict:
    return {
        "status": "ok",
        "service": "opssentinel-ai-engine",
        "version": "1.0.0",
        "agents_count": 7,
    }


@app.get("/api/v1/models/status")
async def models_status() -> dict:
    return await ollama_client.check_status()


@app.post("/api/v1/investigate", response_model=InvestigationReportOutput)
async def investigate_incident(bundle: IncidentEvidenceBundle) -> InvestigationReportOutput:
    return await orchestrator.investigate(bundle)
