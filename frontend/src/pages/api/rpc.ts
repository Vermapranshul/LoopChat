import type { NextApiRequest, NextApiResponse } from 'next';

const BACKEND_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { method = 'GET', path, body } = req.body as {
      method?: string;
      path?: string;
      body?: unknown;
    };

    if (!path || !path.startsWith('/api/')) {
      return res.status(400).json({ error: 'Invalid path' });
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (req.headers.authorization) {
      headers['Authorization'] = req.headers.authorization;
    }

    const upstream = await fetch(`${BACKEND_URL}${path}`, {
      method,
      headers,
      body: method !== 'GET' && method !== 'HEAD' && body !== undefined ? JSON.stringify(body) : undefined,
    });

    const text = await upstream.text();
    res.status(upstream.status);
    try {
      return res.json(JSON.parse(text));
    } catch {
      return res.send(text);
    }
  } catch (err) {
    return res.status(502).json({ error: 'Upstream request failed' });
  }
}
