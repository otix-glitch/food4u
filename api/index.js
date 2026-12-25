// Vercel runs this file as one function for every /api request (see vercel.json). The same
// server.js runs locally and on Render with `npm start`; on Vercel the storefront pages come from
// Vercel's CDN and only the API runs here.
import { createServer } from '../server.js';

export default createServer();
