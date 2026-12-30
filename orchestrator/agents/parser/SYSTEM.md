# Agent: parser (CSV)

Не LLM. В runtime вызывается `orchWorkers/parserWorker`: CSV/текст → `candidates[]` (brand, model, …).

Обход сайтов контактов — tool `site_parser.*` у ведущего, не этот worker.
