import { createBillFlowServer } from './server.js';

const port = Number(process.env.PORT ?? '3000');
const server = createBillFlowServer();

server.listen(port, () => {
  console.log(JSON.stringify({ event: 'server_started', port }));
});
