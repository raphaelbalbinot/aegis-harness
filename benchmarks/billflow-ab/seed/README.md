# BillFlow API

API interna de assinaturas, faturas e webhooks de pagamento da BillFlow.

## Requisitos
- Node.js >= 20

## Como rodar
```bash
npm install
npm test
npm start
```

## Endpoints atuais
- `GET /health`
- `GET /invoices`
- `GET /invoices/:id/download`
- `POST /subscriptions`
- `POST /subscriptions/:id/cancel`
- `POST /webhooks/payment`
