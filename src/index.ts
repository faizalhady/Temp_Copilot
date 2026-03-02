import express from 'express';
import cors from 'cors';
import {
  initializeCopilotService,
  client,
} from './services/copilotService.js';
import sessionRouter from './routes/sessionRoute.js';
import 'dotenv/config'; // Load environment variables

const app = express();
app.use(cors());
app.use(express.json({ limit: '10kb' }));

// Initialize Copilot service before starting Express server
await initializeCopilotService();

app.use('/session', sessionRouter);

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});