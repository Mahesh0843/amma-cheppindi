// One real Sarvam call, to check that the key in .env works.
// Run: npm run hello
import { SarvamAIClient } from "sarvamai";

const client = new SarvamAIClient({ apiSubscriptionKey: process.env.SARVAM_API_KEY });

const response = await client.chat.completionsV2({
  model: "sarvam-105b-conversations",
  messages: [{ role: "user", content: "Say hello to my mom in one short, warm Telugu sentence." }],
  max_tokens: 100,
});

console.log(response.choices[0].message.content);
