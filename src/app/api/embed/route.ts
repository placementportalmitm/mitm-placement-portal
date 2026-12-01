import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
    try {
        if (!process.env.GEMINI_API_KEY) {
            throw new Error("GEMINI_API_KEY is missing in .env.local file.");
        }

        const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
        const { text } = await req.json();

        if (!text) {
            return NextResponse.json({ error: "Text is required" }, { status: 400 });
        }

        // Using Google's latest mandatory embedding model
        const model = genAI.getGenerativeModel({ model: "gemini-embedding-001" });
        const result = await model.embedContent(text);

        return NextResponse.json({ embedding: result.embedding.values });
    } catch (error: any) {
        console.error("🔥 Gemini AI Error:", error.message);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}