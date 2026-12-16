# 📓 NotebookLM Clone — RAG Application

> Upload a document and ask it questions. Answers come only from that document, and every answer lists the passages it used, so you can open one and check.

🔗 **Live Demo:** [rag-notebook-lm.netlify.app](https://rag-notebook-lm.netlify.app/)

<p align="center">
  <a href="https://cdn.jsdelivr.net/gh/MohitSAGAR11/Notebook-LM@9e6674b0091c50fd2a4fff87b14d208d93cfae5e/docs/demo.mp4">
    <img src="docs/demo.jpg" alt="Notebook LM: 20-second demo video, click to play" width="760">
  </a>
  <br>
  <sub>▶ 20-second demo (click the image to play) · file: <a href="docs/demo.mp4"><code>docs/demo.mp4</code></a></sub>
</p>

In the video, the app is asked how old the US President must be. It answers from an uploaded copy of the
Constitution, then opens the Article II passage the answer came from. The answer and its sources are a real reply
from the live app; the wait is shortened.

## What you can do

- **Upload one PDF or `.txt` file per notebook**, up to 100 MB. Scanned PDFs without a text layer won't work.
- **Ask in plain language.** Follow-up questions keep the last three exchanges as context.
- **Check any answer.** Each cited passage gets a number; open it to read the full text, its position in the file and its match score.

The live demo runs on free tiers: after a quiet spell the server needs up to a minute to wake, and an answer can take
a minute or more.

---

## Advanced RAG Pipeline

| Step | Stage | Description |
|------|-------|-------------|
| 01 | **Ingestion** | User uploads a PDF or `.txt` file. Text is extracted from PDFs page-by-page using `pdfjs-dist` to optimize memory usage. |
| 02 | **Chunking** | Custom Recursive Character Splitter — 800-character chunks with 150-character overlap. Splits recursively on separators (paragraphs, newlines, sentences, and spaces) to preserve context. Each chunk includes metadata: `{ source, chunkIndex, totalChunks, charCount }`. |
| 03 | **Embedding** | `sentence-transformers/all-MiniLM-L6-v2` runs locally in the backend via `@huggingface/transformers` (quantized ONNX), producing 384-dim normalized vectors in batches of 32. No embedding API key or inference credits needed. |
| 04 | **Storage** | Pinecone serverless index. Chunks are stored in a dedicated document-level namespace to ensure clean isolation between different uploads. |
| 05 | **Advanced Retrieval** | **1. Query Expansion**: The original question is expanded into 3 variants (1 original + 2 rephrasings) via OpenRouter to maximize recall.<br>**2. Multi-Query Search**: Similarity search (Top-K=5) is performed for all 3 variants in Pinecone, and candidate results are merged and deduplicated.<br>**3. LLM Reranking (listwise)**: All merged candidates go to the LLM in a single request, which scores each one's relevance (0–10). High-scoring chunks are sorted (falling back to cosine similarity on ties) and the top 5 are selected. |
| 06 | **Grounded Generation** | The top 5 reranked contexts are formatted into a grounded prompt. An LLM via OpenRouter generates the final answer strictly adhering to the context at a low temperature of `0.1`, and is told to say so when the document doesn't cover the question. Multi-turn chat history is also incorporated. |

---

## Tech Stack

### Backend

| Package | Role |
|---------|------|
| `express` | REST API server |
| `multer` | File upload handling |
| `pdfjs-dist` | PDF text extraction (page-by-page) |
| `@huggingface/transformers` | Local MiniLM embeddings (ONNX) |
| `@pinecone-database/pinecone` | Vector database for namespace storage |
| `openai` | Client for OpenRouter (default `nvidia/nemotron-3-ultra-550b-a55b:free`, falling back to `openrouter/free`) for generation, query expansion, and reranking. 3 LLM requests per question. |

### Frontend

| Package | Role |
|---------|------|
| `vite + react 19` | Build tooling and UI |
| Plain CSS with design tokens | Dark theme, Poppins, orange and lime accents (`src/styles/`) |
| `marked` + `dompurify` | Markdown answers, sanitized before rendering |
| `Intake` | Upload with real byte progress, indexing state, cancel and errors |
| `Transcript` / `Turn` | Questions and answers, revealed progressively |
| `DocCard` / `SourceViewer` | Sources: every cited passage numbered, opened in full with its position and match score |

---

## Setup

### Environment Variables

**`backend/.env`**
```env
PINECONE_API_KEY=your_pinecone_key
PINECONE_INDEX_NAME=notebooklm
OPENROUTER_API_KEY=your_openrouter_api_key
# optional: override the model (free models get retired; openrouter/free is always the fallback)
# OPENROUTER_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free
```

**`frontend/.env`**
```env
VITE_API_URL=backend_deployed_url
```

### Run Locally

```bash
# Backend
cd backend
npm install
npm start

# Frontend
cd frontend
npm install
npm run dev
```

---

## File Structure

```
Notebook-LM/
├── backend/
│   └── src/
│       ├── index.js          # Express server: /api/upload and /api/chat
│       ├── rag.js            # Pipeline: ingest, expand, search, rerank, answer
│       ├── chunker.js        # Recursive character splitter
│       ├── embedder.js       # Local MiniLM embeddings
│       ├── vectorStore.js    # Pinecone, one namespace per document
│       ├── reranker.js       # Listwise LLM reranking
│       └── llm.js            # OpenRouter client with model fallback
├── frontend/
│   └── src/
│       ├── components/
│       │   ├── landing/      # Front page
│       │   ├── workspace/    # Intake, Transcript, Turn, DocCard, SourceViewer, Composer
│       │   └── ui/           # Icons, navigation, source chips
│       ├── hooks/            # useCaseFile (conversation and sources), useReveal
│       ├── lib/              # API client, markdown, source numbering
│       └── styles/           # Tokens, base and form styles
└── docs/                     # Demo video and poster
```
