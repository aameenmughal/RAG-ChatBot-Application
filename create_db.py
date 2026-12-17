from dotenv import load_dotenv
from langchain_community.document_loaders import TextLoader,PyPDFLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_chroma import Chroma
from langchain_google_genai import GoogleGenerativeAIEmbeddings

load_dotenv()


data=PyPDFLoader("document_loader/RusselResume__2_.pdf")
docs=data.load()

splitter = RecursiveCharacterTextSplitter(
    chunk_size=1000,
    chunk_overlap=200
)

chunks = splitter.split_documents(docs)

embeddings=GoogleGenerativeAIEmbeddings(
    model="gemini-embedding-001"
)

vector = Chroma.from_documents(
    documents=chunks,
    embedding=embeddings,
    persist_directory="Chroma-db"
)
