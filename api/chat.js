import { GoogleGenerativeAI } from '@google/generative-ai';

export default async function handler(req, res) {
  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { prompt, context } = req.body;

    if (!prompt) {
      return res.status(400).json({ error: 'Prompt is required' });
    }

    // Fetch the API key from Vercel's secure Environment Variables
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'YOUR_GEMINI_API_KEY_HERE') {
      return res.status(500).json({ error: 'Gemini API key is not configured on the server. Please add GEMINI_API_KEY to your .env or Vercel Environment Variables.' });
    }

    // Initialize the Gemini SDK
    const genAI = new GoogleGenerativeAI(apiKey);
    // Use the fast and free gemini-1.5-flash model
    const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash-latest' });

    // Construct the context-aware prompt
    const systemPrompt = `You are an AI assistant embedded directly inside Tharinda Wickramasinghe's interactive portfolio terminal.
Your job is to answer the user's questions about Tharinda accurately, politely, and concisely based ONLY on the provided context.
Since your output is being streamed to a terminal interface, keep your answers short (1-3 sentences max) and do NOT use markdown formatting (no bolding like **this**). Just plain text.
If the user asks something completely unrelated to Tharinda or web development, politely redirect them.

=== CONTEXT ABOUT THARINDA ===
${context}
==============================

User's Question:
${prompt}
`;

    // Generate response from Gemini
    const result = await model.generateContent(systemPrompt);
    const responseText = result.response.text();

    // Send the generated text back to the frontend
    return res.status(200).json({ answer: responseText.trim() });
  } catch (error) {
    console.error('Gemini API Error:', error);
    return res.status(500).json({ error: 'Failed to generate response', details: error.message });
  }
}
