from dotenv import load_dotenv
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_google_genai import GoogleGenerativeAIEmbeddings
import os
from langchain_community.vectorstores import Chroma
from langchain_core.prompts import ChatPromptTemplate
load_dotenv()


model = ChatGoogleGenerativeAI(
    model = "gemini-3.5-flash-lite",
    api_key = os.getenv("GEMINI_API_KEY")
)

embeddings = GoogleGenerativeAIEmbeddings(
    model="gemini-embedding-001"
)

vectorstore=Chroma(persist_directory="Chroma-db",
                   embedding_function=embeddings)

retriever=vectorstore.as_retriever(
    search_type="mmr",
    search_kwargs={
        "k" : 4,
        "fetch_k" : 10, 
        "lambda_mult" : 0.5
    }
)

prompt=ChatPromptTemplate.from_messages([(
    "system","""You are a helpful assistant.
    Use Only the provided context to answer the question. If the answer is not present in the context say: "I could not find the answer in the document."
    """
),("human","""Context: {context} , Question : {question}""")
    
])

while True:
    query=input("You :")
    if query == 0:
        break
    docs=retriever.invoke(query)

    context="\n\n".join([doc.page_content for doc in docs])

    final_prompt=prompt.invoke({
        "context":context,
        "question":query
    })

    response=model.invoke(final_prompt)

    print(f"\nAI : {response.content[0]["text"]}")