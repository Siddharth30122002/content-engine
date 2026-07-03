import { z } from "zod";
import type { CarouselContent } from "../types/index.js";
import { extractJsonObject } from "../utils/json.js";
import { callGroq } from "./groq.js";

const regeneratedCaptionSchema = z.object({
  caption: z.string().trim().min(1).max(1800),
  cta: z.string().trim().min(1).max(200),
  hashtags: z.array(z.string().trim().regex(/^#[^\s#]+$/)).min(5).max(15)
});

export type RegeneratedCaption = z.infer<typeof regeneratedCaptionSchema>;

export async function regenerateCaption(content: CarouselContent): Promise<RegeneratedCaption> {
  const response = await callGroq(
    [
      {
        role: "system",
        content: [
          "You write accurate, engaging Instagram captions for Indian finance carousels.",
          "Use only claims supported by the supplied slide content.",
          "Write plain text without markdown emphasis.",
          "Return only valid JSON."
        ].join(" ")
      },
      {
        role: "user",
        content: JSON.stringify({
          task: "Regenerate the Instagram caption for this exact carousel.",
          requirements: {
            caption: "2-4 concise paragraphs with a strong opening hook and useful summary. Maximum 1800 characters.",
            cta: "One short save, share, or comment call to action. Maximum 200 characters.",
            hashtags: "5-15 relevant hashtags, each beginning with #.",
            accuracy: "Do not invent facts, figures, products, or regulations that are absent from the slides.",
            disclaimer: "Include: Not financial advice - do your own research before investing.",
            output: {
              caption: "string",
              cta: "string",
              hashtags: ["#Example"]
            }
          },
          carousel: {
            title: content.title,
            slides: content.slides.map((slide, index) => ({
              number: index + 1,
              heading: slide.heading,
              body: slide.body,
              callout: slide.callout,
              stat: slide.stat,
              bullets: slide.bullets
            }))
          }
        })
      }
    ],
    0.7
  );

  return regeneratedCaptionSchema.parse(extractJsonObject(response));
}
