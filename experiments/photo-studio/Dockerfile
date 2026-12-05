FROM python:3.11-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py batch.py studio.py showroom.png ./
RUN useradd -m studio
USER studio
ENV U2NET_HOME=/home/studio/.u2net OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2
RUN python -c "from studio import create_session; create_session()"
CMD ["streamlit","run","app.py","--server.address=0.0.0.0","--server.port=8501","--server.maxUploadSize=20","--browser.gatherUsageStats=false"]
