const { WhisperGateway } = require("./vercel");

// Groq OpenAI-compatible Chat Completions endpoint.
class Groq extends WhisperGateway {
  static stream = true;
  static label = "Groq";
  static endpoint = "https://api.groq.com/openai/v1/chat/completions";
  static headers = { "X-Title": "Jarvis" };
  options() {
    return { temperature: 0.2 };
  }
}

async function groqModels(apiKey, request = fetch) {
  if (!apiKey) throw Error("Add your Groq API key first.");
  const response = await request("https://api.groq.com/openai/v1/models", {
    headers: { Authorization: "Bearer " + apiKey },
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw Error("Groq model list unavailable.");
  const data = (await response.json()).data || [];
  return data
    .map((m) => m.id)
    // Every request carries a picture of the screen. Leave out what can only
    // hear, speak, moderate or read text.
    .filter(
      (id) =>
        typeof id === "string" &&
        id.length > 0 &&
        !/whisper|guard|tts|orpheus|gpt-oss|compound|llama-3|allam/i.test(id),
    )
    .sort()
    .map((id) => ({ id, name: id }));
}

module.exports = { Groq, groqModels };
