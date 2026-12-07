import "dotenv/config";
import { createApp } from "./app";
import { startKeepAlive } from "./lib/keepAlive";

const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
const app = createApp();

app.listen(PORT, () => {
  console.log(`🚀 Quincaillerie Pro API démarrée sur http://localhost:${PORT}`);
  startKeepAlive();
});
