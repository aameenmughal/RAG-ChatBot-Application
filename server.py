import os
import shutil
from pathlib import Path
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from langchain_google_genai import ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings
from langchain_community.vectorstores import Chroma
from langchain_community.document_loaders import PyPDFLoader, TextLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_core.prompts import ChatPromptTemplate

load_dotenv()

app = FastAPI(title="RAG API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

model = ChatGoogleGenerativeAI(
    model="gemini-3.5-flash-lite",
    api_key=os.getenv("GEMINI_API_KEY"),
)

embeddings = GoogleGenerativeAIEmbeddings(
    model="gemini-embedding-001"
)

vectorstore = Chroma(
    persist_directory="Chroma-db",
    embedding_function=embeddings,
)

retriever = vectorstore.as_retriever(
    search_type="mmr",
    search_kwargs={
        "k": 4,
        "fetch_k": 10,
        "lambda_mult": 0.5,
    },
)

prompt = ChatPromptTemplate.from_messages([
    (
        "system",
        """You are a helpful assistant.
Use ONLY the provided context to answer the question. If the answer is not present in the context, say: "I could not find the answer in the document."

Format your response cleanly in Markdown:
- Use clear headings (`##` or `###`) when organizing multi-part answers.
- Use bullet points or numbered lists for steps, items, or key points.
- Use **bold** for important terms and `code` formatting for technical terms or snippets.
- Keep paragraphs concise and easy to scan.""",
    ),
    ("human", "Context: {context}\n\nQuestion: {question}"),
])


class ChatRequest(BaseModel):
    question: str


class ChatResponse(BaseModel):
    answer: str
    sources: list[str]


def _extract_text(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict) and "text" in item:
                parts.append(item["text"])
            elif isinstance(item, str):
                parts.append(item)
        return "".join(parts)
    return str(content)


@app.get("/api/health")
def health():
    return {"status": "ok"}


UPLOAD_DIR = Path("document_loader")
UPLOAD_DIR.mkdir(exist_ok=True)
ALLOWED_EXTENSIONS = {".pdf", ".txt", ".md", ".csv"}


@app.get("/api/documents")
def list_documents():
    files = []
    for p in sorted(UPLOAD_DIR.iterdir()):
        if p.is_file() and not p.name.startswith("."):
            files.append({"name": p.name, "size": p.stat().st_size})
    return {"documents": files}


@app.delete("/api/documents/{filename}")
def delete_document(filename: str):
    safe_name = Path(filename).name
    target = UPLOAD_DIR / safe_name
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Document not found.")

    target.unlink()

    # Remove associated chunks from Chroma-db
    for source_val in (str(target), f"document_loader/{safe_name}"):
        try:
            vectorstore.delete(where={"source": source_val})
        except Exception:
            pass

    return {"deleted": safe_name}


@app.post("/api/upload")
async def upload_documents(files: list[UploadFile] = File(...)):
    if not files:
        raise HTTPException(status_code=400, detail="No files provided.")

    splitter = RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=200)
    uploaded = []

    for file in files:
        ext = Path(file.filename).suffix.lower()
        if ext not in ALLOWED_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
            )

        dest = UPLOAD_DIR / Path(file.filename).name
        with dest.open("wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

        loader = PyPDFLoader(str(dest)) if ext == ".pdf" else TextLoader(str(dest), encoding="utf-8")
        docs = loader.load()
        chunks = splitter.split_documents(docs)
        if chunks:
            vectorstore.add_documents(chunks)

        uploaded.append({"name": dest.name, "chunks": len(chunks)})

    return {"uploaded": uploaded}


@app.post("/api/chat", response_model=ChatResponse)
def chat(req: ChatRequest):
    question = req.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    docs = retriever.invoke(question)
    context = "\n\n".join([doc.page_content for doc in docs])

    final_prompt = prompt.invoke({
        "context": context,
        "question": question,
    })

    response = model.invoke(final_prompt)
    answer = _extract_text(response.content)

    sources = []
    for doc in docs:
        src = doc.metadata.get("source") if hasattr(doc, "metadata") and doc.metadata else None
        if src and src not in sources:
            sources.append(src)

    return ChatResponse(answer=answer, sources=sources)
