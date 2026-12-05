/* eslint-env node */
// Vercel Serverless Function for Gemini API proxy
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

// Models the frontend is allowed to request
const ALLOWED_MODELS = ['gemini-2.5-flash'];

// Firebase Admin only needs the project ID to verify ID tokens
if (!getApps().length) {
  initializeApp({ projectId: process.env.VITE_FIREBASE_PROJECT_ID });
}

// Verify the Firebase ID token from the Authorization header
async function verifyUser(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer (.+)$/);
  if (!match) return null;

  try {
    const decoded = await getAuth().verifyIdToken(match[1]);
    // The app only treats verified email accounts as signed in
    if (!decoded.email_verified) return null;
    return decoded;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const user = await verifyUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required. Please sign in again.' });
  }

  const body = req.body || {};

  console.log('Received API request:', {
    hasPrompt: !!body.prompt,
    promptLength: typeof body.prompt === 'string' ? body.prompt.length : 0
  });

  try {
    const { prompt, model = 'gemini-2.5-flash' } = body;

    // Validate input
    if (!prompt || typeof prompt !== 'string') {
      return res.status(400).json({ error: 'Prompt is required and must be a string' });
    }

    if (prompt.length > 10000) {
      return res.status(400).json({ error: 'Prompt too long (max 10,000 characters)' });
    }

    if (!ALLOWED_MODELS.includes(model)) {
      return res.status(400).json({ error: 'Model not supported' });
    }

    // Server-side key only (never sent to or from the browser)
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error('GEMINI_API_KEY is not configured');
      return res.status(500).json({ error: 'Server is not configured' });
    }

    // Call Gemini API with retry logic
    console.log('Making request to Gemini API...');

    let response;
    // At most 2 attempts; only a 503 (overloaded) is retried
    let retries = 2;
    let lastError;

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [{ text: prompt }]
                }
              ],
              // Gemini 2.5 counts thinking tokens toward maxOutputTokens
              generationConfig: {
                maxOutputTokens: 8192,
                thinkingConfig: { thinkingBudget: 1024 }
              }
            })
          }
        );

        console.log(`Response status: ${response.status}`);

        if (response.ok) {
          break; // Success, exit retry loop
        }

        const errorData = await response.json();
        lastError = errorData;

        // If it's a 503 (overloaded) and we have retries left
        if (response.status === 503 && attempt < retries) {
          console.log(`Attempt ${attempt} failed with ${response.status}, retrying in ${attempt * 2} seconds...`);
          await new Promise(resolve => setTimeout(resolve, attempt * 2000));
          continue;
        }

        // For other errors or no retries left, break
        break;

      } catch (error) {
        console.error(`Attempt ${attempt} failed with network error:`, error.message);
        lastError = { error: { message: error.message } };
        break;
      }
    }

    if (!response || !response.ok) {
      console.error('Gemini API error after retries:', response?.status, lastError?.error?.message);
      return res.status(response?.status || 500).json({
        error: lastError?.error?.message || 'Failed to generate content after multiple attempts'
      });
    }

    const data = await response.json();
    console.log('Gemini API success');
    res.json(data);

  } catch (error) {
    console.error('Proxy error:', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
}
