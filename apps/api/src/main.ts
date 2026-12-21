import 'dotenv/config';
import 'reflect-metadata';
import { createApp } from './app.factory';

async function bootstrap() {
  const app = await createApp();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port, process.env.HOST ?? '0.0.0.0');
  console.log(`API Klemora në http://localhost:${port}`);
}
void bootstrap();
