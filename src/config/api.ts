// API configuration
// The /api/* serverless functions are served from the same origin as the app,
// both on Vercel and locally with `vercel dev` (npm run dev:serverless)
export const API_BASE_URL = '';

export const API_ENDPOINTS = {
  GEMINI: `${API_BASE_URL}/api/gemini`,
  HEALTH: `${API_BASE_URL}/api/health`,
}; 
