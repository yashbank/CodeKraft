import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

import { BlogTeaserCard } from "../BlogTeaserCard";
import { CaseStudyCard } from "../CaseStudyCard";
import { Container } from "../Container";
import { InquiryForm } from "../InquiryForm";
import { LogoStrip } from "../LogoStrip";
import { ProductCard } from "../ProductCard";
import { Reveal } from "../Reveal";
import { SectionHeading } from "../SectionHeading";
import { ServiceCard } from "../ServiceCard";
import { StatTile } from "../StatTile";
import { TestimonialCard } from "../TestimonialCard";
import type {
  BlogTeaser,
  CaseStudySummary,
  ClientLogo,
  FaqItem,
  LandingContent,
  ProductSummary,
  Service,
  ServiceOption,
  Testimonial,
} from "../types";
import { Chapter } from "./Chapter";
import { ChapterCtas } from "./ChapterCtas";
import { FaqSection } from "./FaqSection";
import { LandingHero } from "./LandingHero";
import { StoryRail } from "./StoryRail";

export interface LandingPageProps {
  content: LandingContent;
  services: Service[];
  featuredProducts: ProductSummary[];
  caseStudies: CaseStudySummary[];
  testimonials: Testimonial[];
  logos: ClientLogo[];
  blogTeasers: BlogTeaser[];
  serviceOptions: ServiceOption[];
  faqs: FaqItem[];
}

const CHAPTERS = [
  { id: "who", label: "Who we are" },
  { id: "build", label: "What we build" },
  { id: "sell", label: "What we sell" },
  { id: "proof", label: "Proof" },
  { id: "talk", label: "Talk to us" },
];

/**
 * SCR-SITE-01 — five story chapters (D-801). Server component; the only client islands are the
 * hero CTA sheet, the rail, reveals and the chapter-5 form. Empty rules from the spec: no featured
 * products → "Products coming soon" band; no case studies → logos + testimonials only; no blogs →
 * teaser row omitted.
 */
export function LandingPage({
  content,
  services,
  featuredProducts,
  caseStudies,
  testimonials,
  logos,
  blogTeasers,
  serviceOptions,
  faqs,
}: LandingPageProps) {
  return (
    <>
      <StoryRail chapters={CHAPTERS} />
      <LandingHero content={content.who} serviceOptions={serviceOptions} />

      <Chapter
        id="build"
        eyebrow={content.build.eyebrow}
        title={content.build.title}
        body={content.build.body}
        style={content.build.style}
        layout="split"
      >
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {services.map((s, i) => (
            <Reveal as="li" key={s.slug} delay={i}>
              <ServiceCard service={s} className="h-full" />
            </Reveal>
          ))}
        </ul>
        <ChapterCtas
          cta={content.build.cta}
          fallback={[{ label: "See all services", href: "/services" }]}
        />
      </Chapter>

      <Chapter
        id="sell"
        eyebrow={content.sell.eyebrow}
        title={content.sell.title}
        body={content.sell.body}
        style={content.sell.style}
        className="bg-[image:var(--ck-gradient-section)]"
      >
        {featuredProducts.length > 0 ? (
          <>
            <ul className="-mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3 2xl:grid-cols-4">
              {featuredProducts.slice(0, 6).map((p, i) => (
                <Reveal
                  as="li"
                  key={p.id}
                  delay={i}
                  className="w-[82vw] shrink-0 snap-start sm:w-auto"
                >
                  <ProductCard product={p} className="h-full" />
                </Reveal>
              ))}
            </ul>
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-border px-6 py-12 text-center">
            <p className="text-h4">Explore our products</p>
            <p className="mt-2 text-body-sm text-fg-muted">
              Browse our catalog or tell us what you need built.
            </p>
            <Button asChild className="mt-6">
              <Link href="/contact">Start a project</Link>
            </Button>
          </div>
        )}
        <ChapterCtas
          cta={content.sell.cta}
          fallback={
            featuredProducts.length > 0
              ? [{ label: "Explore all products", href: "/products" }]
              : []
          }
        />
      </Chapter>

      <Chapter
        id="proof"
        eyebrow={content.proof.eyebrow}
        title={content.proof.title}
        body={content.proof.body}
        style={content.proof.style}
      >
        <div className="space-y-12">
          {content.proof.stats.length > 0 ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {content.proof.stats.map((s, i) => (
                <Reveal key={s.label} delay={i}>
                  <StatTile label={s.label} value={s.value} />
                </Reveal>
              ))}
            </div>
          ) : null}
          {caseStudies.length > 0 ? (
            <ul className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3">
              {caseStudies.slice(0, 3).map((c, i) => (
                <Reveal
                  as="li"
                  key={c.slug}
                  delay={i}
                  className="w-[82vw] shrink-0 snap-start sm:w-auto"
                >
                  <CaseStudyCard study={c} className="h-full" />
                </Reveal>
              ))}
            </ul>
          ) : null}
          {testimonials.length > 0 ? (
            <ul className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {testimonials.slice(0, 3).map((t, i) => (
                <Reveal as="li" key={t.id} delay={i}>
                  <TestimonialCard testimonial={t} />
                </Reveal>
              ))}
            </ul>
          ) : null}
          <ChapterCtas cta={content.proof.cta} className="" />
        </div>
      </Chapter>

      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6">
        <Reveal>
          <LogoStrip logos={logos} />
        </Reveal>
      </div>

      <Chapter
        id="talk"
        eyebrow={content.talk.eyebrow}
        title={content.talk.title}
        body={content.talk.body}
        style={content.talk.style}
        layout="split"
      >
        <Reveal className="rounded-xl border border-border bg-surface p-6 shadow-1 lg:p-8">
          <InquiryForm variant="compact" serviceOptions={serviceOptions} />
          <div className="mt-4 border-t border-border pt-4">
            <ChapterCtas
              cta={content.talk.cta}
              fallback={[{ label: "Explore products", href: "/products" }]}
              className=""
            />
          </div>
        </Reveal>
      </Chapter>

      {blogTeasers.length > 0 ? (
        <section aria-labelledby="from-the-blog" className="border-t border-border py-16 lg:py-24">
          <Container>
            <SectionHeading
              id="from-the-blog"
              eyebrow="From the blog"
              title="Deep dives into the products we build"
              action={
                <Button asChild variant="link">
                  <Link href="/blog">
                    All articles <ArrowRightIcon aria-hidden />
                  </Link>
                </Button>
              }
            />
            <ul className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
              {blogTeasers.slice(0, 3).map((b, i) => (
                <Reveal as="li" key={b.slug} delay={i}>
                  <BlogTeaserCard post={b} className="h-full" />
                </Reveal>
              ))}
            </ul>
          </Container>
        </section>
      ) : null}

      <FaqSection faqs={faqs} />
    </>
  );
}
