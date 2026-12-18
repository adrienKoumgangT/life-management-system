# Reads bank statement PDFs for the app. Internal service: no port is published, only the API container reaches it.
FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY intesa.py server.py ./
RUN useradd --system --no-create-home --uid 10001 reader
USER reader
EXPOSE 8090
HEALTHCHECK --interval=10s --timeout=3s --retries=6 CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8090/health',timeout=2)"
CMD ["python", "server.py"]
