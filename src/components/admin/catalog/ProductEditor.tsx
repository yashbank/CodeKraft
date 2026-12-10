"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import {
  ArrowLeftIcon,
  CheckIcon,
  CircleIcon,
  ExternalLinkIcon,
  GripVerticalIcon,
  PlusIcon,
  UploadIcon,
  PlayIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { SEMVER_PATTERN } from "@/modules/catalog/contracts";
import { slugify } from "@/modules/catalog/slugs";
import { fromPlainText, toPlainText } from "@/modules/content/plain-text";
import {
  createProduct,
  createProductVersion,
  proposeOwnershipSplit,
  removeOffering,
  removeProductFaq,
  removeProductTestimonial,
  publishProductBlogById,
  reorderProductFaqsList,
  requestProductArchive,
  requestProductDelete,
  saveOffering,
  saveProductBlog,
  saveProductFaq,
  saveProductTestimonial,
  unpublishProductBlogById,
  setOfferingPaymentMethods,
  setOfferingPrices,
  submitProductForApproval,
  unpublishProduct,
  updateProduct,
} from "@/modules/catalog/admin-mutations";
import {
  attachProductMedia,
  detachProductMedia,
  reorderProductMedia,
} from "@/modules/media/admin-mutations";
import { ApprovalGateNotice, Banner } from "../Banner";
import { formatDate, formatDateTime, percentFromBps } from "../format";
import { useAdminCurrency, useAdminMoney } from "../AdminCurrency";
import { convertWithTable, mismatchedPriceRows } from "@/lib/currency-convert";
import { CURRENCIES, type Currency } from "@/lib/money";
import { productSeo } from "@/lib/seo";
import { SeoLimitField } from "../SeoLimitField";
import { SeoPreview } from "../SeoPreview";
import {
  SEO_DESCRIPTION_HINT,
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_HINT,
  SEO_TITLE_MAX,
  SLUG_MAX,
} from "@/modules/_shared/zod";
import { RowActions } from "../RowActions";
import { Field, RichTextField } from "../RichTextField";
import type {
  CategoryNode,
  FaqItem,
  OfferingRow,
  ProductEditorData,
  ProductFlag,
  ProductVersionRow,
  TestimonialItem,
} from "../types";
import { SplitEditor, splitSummary, type SplitValue } from "./SplitEditor";

const TABS = [
  ["basics", "Basics"],
  ["content", "Content"],
  ["media", "Media"],
  ["offerings", "Offerings & prices"],
  ["delivery", "Delivery config"],
  ["ownership", "Ownership / split"],
  ["seo", "SEO"],
  ["blog", "Blog"],
  ["versions", "Versions"],
  ["testimonials", "Testimonials"],
  ["faqs", "FAQs"],
  ["publish", "Publish / schedule"],
] as const;
type TabKey = (typeof TABS)[number][0];

const FLAGS: Array<{ key: ProductFlag; label: string; hint: string }> = [
  { key: "is_featured", label: "Featured", hint: "Shown on the landing page." },
  {
    key: "is_unlisted",
    label: "Unlisted",
    hint: "Excluded from listings, search and sitemap; direct link only.",
  },
  { key: "is_coming_soon", label: "Coming soon", hint: "Hides the Buy button; shows Notify me." },
  { key: "is_refundable", label: "Refundable", hint: "Enables refund proposals for this product." },
  {
    key: "tax_enabled",
    label: "Tax enabled",
    hint: "Tax applies only once a GSTIN is configured in Settings.",
  },
];

type LifecycleDialogKind = "unpublish" | "archive" | "delete";

/** Mirrors `src/modules/offerings/types.ts` enums — kept as plain literals here (not imported)
 * so this client component doesn't pull in that module's server-only dependency graph. */
const PURCHASE_MODELS = ["one_time", "subscription", "custom_quote"] as const;
const BILLING_INTERVALS = ["monthly", "quarterly", "annual"] as const;
const DELIVERY_TYPES = ["saas", "hosted", "download", "license", "service", "custom"] as const;
const PURCHASE_MODEL_LABEL: Record<(typeof PURCHASE_MODELS)[number], string> = {
  one_time: "One-time",
  subscription: "Subscription",
  custom_quote: "Custom quote",
};
const DELIVERY_TYPE_LABEL: Record<(typeof DELIVERY_TYPES)[number], string> = {
  saas: "SaaS",
  hosted: "Hosted",
  download: "Download",
  license: "License",
  service: "Service",
  custom: "Custom",
};
const PROVISIONING_MODES = ["manual", "automated"] as const;
const UPDATE_POLICIES = ["all_free", "during_access", "major_paid"] as const;
const UPDATE_POLICY_LABEL: Record<(typeof UPDATE_POLICIES)[number], string> = {
  all_free: "All updates free",
  during_access: "Updates during access window",
  major_paid: "Major versions paid",
};
/** Delivery types whose config commonly uses a repo/app URL + "customer hosted" toggle. */
const HOSTED_DELIVERY_TYPES = new Set<(typeof DELIVERY_TYPES)[number]>(["saas", "hosted"]);

export interface ProductEditorProps {
  product: ProductEditorData;
  /** Real category tree, for the Basics category picker and its ids. */
  categories: CategoryNode[];
  approvers: string[];
  listHref: string;
  approvalsHref: string;
  /** Currencies enabled in Settings; base first. */
  currencies: string[];
  gstinConfigured: boolean;
  initialTab?: TabKey;
  isNew?: boolean;
}

/**
 * Price (minor units) to prefill when editing: only the stored row in that currency. Never a
 * converted copy — saving it would pin a stale explicit price in that currency (C16-01).
 */
function offeringPriceDefault(o: OfferingRow, currency: Currency): number | undefined {
  return o.prices.find((p) => p.currency === currency)?.amountMinor;
}

function flattenCategoryOptions(nodes: CategoryNode[]): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  for (const c of nodes) {
    out.push({ id: c.id, label: c.name });
    for (const ch of c.children ?? []) out.push({ id: ch.id, label: `${c.name} › ${ch.name}` });
  }
  return out;
}

/**
 * SCR-ADM-04 — the product editor: sticky header with autosave status and approval chip, 220 px
 * vertical tab rail with completeness ticks, and the twelve tab panels.
 *
 * Basics / Content / SEO each save independently (their own form + `updateProduct` patch);
 * FAQs, testimonials, the ownership split, offerings (create/edit/delete), per-offering
 * delivery config and media upload/reorder each have their own real mutation. The Blog tab is
 * its own independent form + `upsertProductBlogAction`/publish/unpublish (BUG-042).
 */
export function ProductEditor({
  product,
  categories,
  approvers,
  listHref,
  approvalsHref,
  gstinConfigured,
  initialTab = "basics",
  isNew = false,
}: ProductEditorProps) {
  const { money, original } = useAdminMoney();
  // stored-currency text ("$1,001.00"), not converted to the admin's currency
  const nativeMoney = (m: { amountMinor: number; currency: Currency }) => original(m) ?? money(m);
  const adminCfg = useAdminCurrency();
  // Price entry currency: defaults to the INR base; another currency is only stored when picked.
  const [offeringPriceCurrency, setOfferingPriceCurrency] = React.useState<Currency>("INR");
  const router = useRouter();
  const [tab, setTab] = React.useState<TabKey>(initialTab);
  const productId = product.id;
  const [expectedUpdatedAt, setExpectedUpdatedAt] = React.useState(product.updatedAt);
  const [flags, setFlags] = React.useState<ReadonlySet<ProductFlag>>(new Set(product.flags));
  const [slug, setSlug] = React.useState(product.slug);
  // Only matters for `isNew`: the Slug field's hint promises auto-generation from the Name
  // field, but nothing wired that up — for a new product `slug` starts empty and stays empty
  // unless the admin notices and types one manually, which silently fails `saveBasics`'s
  // required-fields guard. Tracks whether the admin has typed into the Slug field directly, so
  // once they have, further Name edits stop overwriting their choice.
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [tags, setTags] = React.useState<string[]>(product.tags);
  const [newTag, setNewTag] = React.useState("");
  const [techStack, setTechStack] = React.useState<string[]>(product.techStack);
  const [newTech, setNewTech] = React.useState("");
  const [features, setFeatures] = React.useState<string[]>(product.features);
  const [benefits, setBenefits] = React.useState<string[]>(product.benefits);
  const [faqs, setFaqs] = React.useState<Array<FaqItem & { isNew?: boolean }>>(
    product.faqs.map((f) => ({ ...f })),
  );
  const [testimonials, setTestimonials] = React.useState<
    Array<TestimonialItem & { isNew?: boolean }>
  >(product.testimonials.map((t) => ({ ...t })));
  const [savingTab, setSavingTab] = React.useState<TabKey | null>(null);
  const [lifecycleDialog, setLifecycleDialog] = React.useState<LifecycleDialogKind | null>(null);
  const [lifecycleReason, setLifecycleReason] = React.useState("");
  const [lifecycleBusy, setLifecycleBusy] = React.useState(false);
  const [proposing, setProposing] = React.useState(false);
  const [addOfferingOpen, setAddOfferingOpen] = React.useState(false);
  const [savingOffering, setSavingOffering] = React.useState(false);
  // `null` = the dialog is creating a new offering; otherwise it's editing this one (prefilled).
  const [editingOffering, setEditingOffering] = React.useState<OfferingRow | null>(null);
  const [removingOfferingId, setRemovingOfferingId] = React.useState<string | null>(null);
  const [savingDeliveryFor, setSavingDeliveryFor] = React.useState<string | null>(null);
  const [offeringPurchaseModel, setOfferingPurchaseModel] =
    React.useState<(typeof PURCHASE_MODELS)[number]>("one_time");
  const [offeringBillingInterval, setOfferingBillingInterval] =
    React.useState<(typeof BILLING_INTERVALS)[number]>("monthly");
  const [offeringDeliveryType, setOfferingDeliveryType] =
    React.useState<(typeof DELIVERY_TYPES)[number]>("download");
  const mediaFileInputRef = React.useRef<HTMLInputElement>(null);
  const [pendingMediaFile, setPendingMediaFile] = React.useState<File | null>(null);
  const [pendingMediaAlt, setPendingMediaAlt] = React.useState("");
  const [uploadingMedia, setUploadingMedia] = React.useState(false);
  const [removingMediaId, setRemovingMediaId] = React.useState<string | null>(null);
  const [reorderingMedia, setReorderingMedia] = React.useState(false);
  const [blogCover, setBlogCover] = React.useState<{ mediaId?: string; url?: string }>({
    mediaId: product.blog.coverMediaId,
    url: product.blog.coverUrl,
  });
  const [blogCoverUploading, setBlogCoverUploading] = React.useState(false);
  const blogCoverInputRef = React.useRef<HTMLInputElement>(null);
  const [blogPublishing, setBlogPublishing] = React.useState(false);
  const [versions, setVersions] = React.useState<ProductVersionRow[]>(product.versions);
  const [newVersion, setNewVersion] = React.useState("");
  const [versionSummary, setVersionSummary] = React.useState("");
  const [versionAdded, setVersionAdded] = React.useState("");
  const [versionChanged, setVersionChanged] = React.useState("");
  const [versionFixed, setVersionFixed] = React.useState("");
  const [versionBreaking, setVersionBreaking] = React.useState("");
  const [versionReleaseFile, setVersionReleaseFile] = React.useState<{
    mediaId?: string;
    name?: string;
  }>({});
  const [versionReleaseFileUploading, setVersionReleaseFileUploading] = React.useState(false);
  const versionReleaseFileInputRef = React.useRef<HTMLInputElement>(null);
  const [savingVersion, setSavingVersion] = React.useState(false);
  const active = product.ownership.find((o) => o.status === "active");
  // Only a row with an approvalId is a real in-review proposal; the
  // auto-assigned initial v1 split (no approvalId) must not block new
  // proposals (BUG-041), matching the server-side guard in ownership/service.ts.
  const pendingOwnership = product.ownership.find((o) => o.status === "pending" && o.approvalId);
  const [split, setSplit] = React.useState<SplitValue>({
    companyCutBps: active?.companyCutBps ?? 10000,
    lines: active?.lines ?? [],
  });
  const categoryOptions = flattenCategoryOptions(categories);

  const complete: Record<TabKey, boolean> = {
    basics: true,
    content: product.description.length > 0,
    media: product.media.length > 0,
    offerings: product.offerings.length > 0,
    delivery: product.offerings.length > 0,
    ownership: Boolean(active),
    seo: product.seo.title.length > 0,
    blog: product.blog.status === "published",
    versions: product.versions.length > 0,
    testimonials: product.testimonials.length > 0,
    faqs: product.faqs.length > 0,
    publish: product.status === "published",
  };

  function addTag() {
    const v = newTag.trim().toLowerCase();
    if (v && !tags.includes(v)) setTags((l) => [...l, v]);
    setNewTag("");
  }
  function addTech() {
    const v = newTech.trim();
    if (v && !techStack.includes(v)) setTechStack((l) => [...l, v]);
    setNewTech("");
  }

  async function saveBasics(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const shortDescription = String(data.get("shortDescription") ?? "").trim();
    const categoryId = String(data.get("categoryId") ?? "none");
    if (!name || !slug || !shortDescription) {
      toast.error("Name, slug and short description are required.");
      return;
    }
    setSavingTab("basics");
    if (isNew) {
      const result = await createProduct({
        name,
        slug,
        shortDescription,
        categoryId: categoryId === "none" ? undefined : categoryId,
        tags,
      });
      if (!result.ok) {
        setSavingTab(null);
        toast.error(result.error.message);
        return;
      }
      toast.success("Product created as a draft — continue editing below.");
      // Deliberately NOT clearing `savingTab` here: on a cold Vercel/Next.js instance the
      // client-side RSC navigation below can take several more seconds after this point (real-
      // browser measurement: ~7s for the mutation to resolve, another ~8s for the route to
      // actually land — see docs/handoff/2026-10-06-overnight-progress.md "Real browser
      // verification"). This component stays mounted on `/admin/products/new` for that whole
      // window. Leaving the button in its `loading`/disabled state for that window is the only
      // signal the admin has that something is still happening — without it, the button
      // re-enables immediately after the toast while the page still looks exactly like the
      // empty "New product" form, which both reads as "frozen" and (if clicked a second time)
      // re-submits the same name/slug into a now-real CONFLICT error, since the first submit
      // already succeeded server-side. `savingTab` is irrelevant once the route actually changes
      // (this component unmounts), so there's nothing to reset on the success path.
      router.push(`/admin/products/${result.data.productId}`);
      return;
    }
    const result = await updateProduct({
      productId,
      expectedUpdatedAt,
      patch: {
        name,
        slug,
        shortDescription,
        categoryId: categoryId === "none" ? null : categoryId,
        tags,
        isFeatured: flags.has("is_featured"),
        isUnlisted: flags.has("is_unlisted"),
        isComingSoon: flags.has("is_coming_soon"),
        isRefundable: flags.has("is_refundable"),
        taxEnabled: flags.has("tax_enabled"),
      },
    });
    setSavingTab(null);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setExpectedUpdatedAt(new Date(result.data.product.updatedAt).toISOString());
    toast.success("Basics saved");
    router.refresh();
  }

  async function saveContent(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isNew) return;
    const data = new FormData(e.currentTarget);
    const description = String(data.get("description") ?? "");
    const liveDemoUrl = String(data.get("liveDemoUrl") ?? "").trim();
    setSavingTab("content");
    const result = await updateProduct({
      productId,
      expectedUpdatedAt,
      patch: {
        descriptionJson: description.trim().length > 0 ? fromPlainText(description) : null,
        features: features.map((title) => ({ title })),
        benefits: benefits.map((title) => ({ title })),
        techStack,
        liveDemoUrl: liveDemoUrl.length > 0 ? liveDemoUrl : null,
      },
    });
    setSavingTab(null);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setExpectedUpdatedAt(new Date(result.data.product.updatedAt).toISOString());
    toast.success("Content saved");
    router.refresh();
  }

  async function saveSeo(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isNew) return;
    const data = new FormData(e.currentTarget);
    const seoTitle = String(data.get("seoTitle") ?? "").trim();
    const seoDescription = String(data.get("seoDescription") ?? "").trim();
    const canonicalUrl = String(data.get("canonicalUrl") ?? "").trim();
    const ogImageMediaId = String(data.get("ogImageMediaId") ?? "none");
    setSavingTab("seo");
    const result = await updateProduct({
      productId,
      expectedUpdatedAt,
      patch: {
        seoTitle: seoTitle.length > 0 ? seoTitle : null,
        seoDescription: seoDescription.length > 0 ? seoDescription : null,
        canonicalUrl: canonicalUrl.length > 0 ? canonicalUrl : null,
        ogImageMediaId: ogImageMediaId === "none" ? null : ogImageMediaId,
      },
    });
    setSavingTab(null);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setExpectedUpdatedAt(new Date(result.data.product.updatedAt).toISOString());
    toast.success("SEO saved");
    router.refresh();
  }

  async function handleBlogCoverChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBlogCoverUploading(true);
    try {
      const { uploadMediaFile } = await import("@/lib/admin/media-upload");
      const up = await uploadMediaFile(file, "product_image");
      setBlogCover({ mediaId: up.mediaId, url: up.url ?? URL.createObjectURL(file) });
      toast.success("Cover uploaded — save the blog post to apply it");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBlogCoverUploading(false);
    }
  }

  async function saveBlog(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isNew) return;
    const data = new FormData(e.currentTarget);
    const title = String(data.get("blogTitle") ?? "").trim();
    const slug = String(data.get("blogSlug") ?? "").trim() || slugify(title);
    const excerpt = String(data.get("blogExcerpt") ?? "").trim();
    const body = String(data.get("blogBody") ?? "");
    const seoTitle = String(data.get("blogSeoTitle") ?? "").trim();
    const seoDescription = String(data.get("blogSeoDescription") ?? "").trim();
    if (!title || !slug || !excerpt) {
      toast.error("Blog title, slug and excerpt are required.");
      return;
    }
    setSavingTab("blog");
    const result = await saveProductBlog({
      productId,
      slug,
      title,
      excerpt,
      bodyJson: fromPlainText(body),
      coverMediaId: blogCover.mediaId,
      seoTitle: seoTitle.length > 0 ? seoTitle : undefined,
      seoDescription: seoDescription.length > 0 ? seoDescription : undefined,
    });
    setSavingTab(null);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success("Blog post saved");
    router.refresh();
  }

  async function handleVersionReleaseFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setVersionReleaseFileUploading(true);
    try {
      const { uploadMediaFile } = await import("@/lib/admin/media-upload");
      const up = await uploadMediaFile(file, "release_file");
      setVersionReleaseFile({ mediaId: up.mediaId, name: file.name });
      toast.success("Release file uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setVersionReleaseFileUploading(false);
    }
  }

  function splitLines(value: string): string[] | undefined {
    const lines = value
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    return lines.length > 0 ? lines : undefined;
  }

  async function saveVersion() {
    const version = newVersion.trim();
    if (!SEMVER_PATTERN.test(version)) {
      toast.error("Version must be a valid semver string, e.g. 1.2.0");
      return;
    }
    setSavingVersion(true);
    const result = await createProductVersion({
      productId,
      version,
      changelogJson: {
        summary: versionSummary.trim().length > 0 ? versionSummary.trim() : undefined,
        added: splitLines(versionAdded),
        changed: splitLines(versionChanged),
        fixed: splitLines(versionFixed),
        breaking: splitLines(versionBreaking),
      },
      releaseFile: versionReleaseFile.mediaId ? { mediaId: versionReleaseFile.mediaId } : undefined,
    });
    setSavingVersion(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setVersions((v) => [
      {
        version: result.data.version.version,
        releasedAt: result.data.version.releasedAt,
        files: versionReleaseFile.mediaId ? 1 : 0,
        changelog: result.data.version.changelog?.summary ?? "",
      },
      ...v,
    ]);
    setNewVersion("");
    setVersionSummary("");
    setVersionAdded("");
    setVersionChanged("");
    setVersionFixed("");
    setVersionBreaking("");
    setVersionReleaseFile({});
    toast.success("Version added");
    router.refresh();
  }

  async function handleBlogPublishToggle() {
    setBlogPublishing(true);
    const result =
      product.blog.status === "published"
        ? await unpublishProductBlogById({ productId })
        : await publishProductBlogById({ productId });
    setBlogPublishing(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(product.blog.status === "published" ? "Blog unpublished" : "Blog published");
    router.refresh();
  }

  async function confirmLifecycle() {
    if (!lifecycleDialog) return;
    if (lifecycleReason.trim().length === 0) {
      toast.error("A reason is required.");
      return;
    }
    setLifecycleBusy(true);
    const result =
      lifecycleDialog === "unpublish"
        ? await unpublishProduct({ productId, reason: lifecycleReason.trim() })
        : lifecycleDialog === "archive"
          ? await requestProductArchive({ productId, reason: lifecycleReason.trim() })
          : await requestProductDelete({ productId, reason: lifecycleReason.trim() });
    setLifecycleBusy(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(
      lifecycleDialog === "unpublish"
        ? "Unpublished"
        : `Approval requested — waiting for ${approvers[0] ?? "another admin"}`,
    );
    setLifecycleDialog(null);
    setLifecycleReason("");
    router.refresh();
  }

  /** Required readiness items still missing (SEO is optional). BUG-061. */
  const missingReadiness = [
    ...(complete.offerings ? [] : ["Offering with base price and payment method"]),
    ...(complete.media ? [] : ["At least one media file (image, video or PDF)"]),
    ...(complete.ownership ? [] : ["Ownership active or pending"]),
  ];

  async function submitForApproval(publishAt: string) {
    if (missingReadiness.length > 0) {
      toast.error(`Not ready to publish: ${missingReadiness.join("; ")}`);
      return;
    }
    let result;
    try {
      result = await submitProductForApproval({
        productId,
        publishAt: publishAt.length > 0 ? new Date(publishAt).toISOString() : undefined,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't submit for approval");
      return;
    }
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(`Submitted for approval — waiting for ${approvers[0] ?? "another admin"}`);
    router.refresh();
  }

  async function submitOwnershipProposal(effectiveFrom: string) {
    const grandTotal = split.companyCutBps + split.lines.reduce((s, l) => s + l.bps, 0);
    if (grandTotal !== 10000) return;
    await proposeSplit(split, effectiveFrom);
  }

  async function proposeSplit(next: SplitValue, effectiveFrom: string) {
    const result = await proposeOwnershipSplit({
      productId,
      companyCutBps: next.companyCutBps,
      lines: next.lines
        .filter((l) => l.partnerId)
        .map((l) => ({ partnerId: l.partnerId, shareBps: l.bps })),
      effectiveFrom: effectiveFrom ? new Date(effectiveFrom).toISOString() : undefined,
    });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(`Approval requested — waiting for ${approvers[0] ?? "another admin"}`);
    setProposing(false);
    router.refresh();
  }

  /** Opens the offering dialog — `null` for "Add offering", an existing row to edit it prefilled. */
  function openOfferingDialog(offering: OfferingRow | null) {
    setEditingOffering(offering);
    setOfferingPriceCurrency("INR");
    setOfferingPurchaseModel(offering?.purchaseModel ?? "one_time");
    setOfferingBillingInterval(offering?.billingInterval ?? "monthly");
    setOfferingDeliveryType(offering?.deliveryType ?? "download");
    setAddOfferingOpen(true);
  }

  /**
   * Creates a new offering, or saves an edit to `editingOffering`. `upsertOffering` is a full
   * replace (see `offeringsService.upsertOffering`), so every field the dialog doesn't expose
   * (slug, position, isDefault, trialDays, licenseType, deliveryConfig, serviceSteps, status)
   * has to be carried over from the existing row on an edit, or it gets silently cleared.
   */
  async function handleSaveOffering(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("offeringName") ?? "").trim();
    const priceInput = String(data.get("offeringPrice") ?? "").trim();
    const priceInr = Number(priceInput);
    if (!name || !priceInput || !Number.isFinite(priceInr) || priceInr <= 0) {
      toast.error("Name and a price above 0 are required.");
      return;
    }
    const existing = editingOffering;
    setSavingOffering(true);
    const isDefault = existing ? existing.isDefault : product.offerings.length === 0;
    const slugValue = existing ? existing.slug : slugify(name) || `offering-${Date.now()}`;
    const deliveryConfigPayload: Record<string, unknown> = existing
      ? {
          provisioning: existing.deliveryConfig.provisioning,
          updatePolicy: existing.deliveryConfig.updatePolicy,
          ...(existing.deliveryConfig.downloadCap !== undefined
            ? { downloadCap: existing.deliveryConfig.downloadCap }
            : {}),
          ...(existing.deliveryConfig.accessMonths !== undefined &&
          existing.deliveryConfig.accessMonths !== null
            ? { accessMonths: existing.deliveryConfig.accessMonths }
            : {}),
          ...(existing.deliveryConfig.instructionsText
            ? { instructionsJson: fromPlainText(existing.deliveryConfig.instructionsText) }
            : {}),
          ...(existing.deliveryConfig.repoUrl ? { repoUrl: existing.deliveryConfig.repoUrl } : {}),
          ...(existing.deliveryConfig.appUrl ? { appUrl: existing.deliveryConfig.appUrl } : {}),
          ...(existing.deliveryConfig.customerHosted ? { customerHosted: true } : {}),
        }
      : { provisioning: "manual", updatePolicy: "all_free" };
    const serviceSteps =
      offeringDeliveryType === "service"
        ? existing?.serviceSteps && existing.serviceSteps.length > 0
          ? existing.serviceSteps
          : [{ key: "delivery", title: "Delivery" }]
        : existing?.serviceSteps;

    const upsertResult = await saveOffering({
      productId,
      ...(existing ? { offeringId: existing.id } : {}),
      name,
      slug: slugValue,
      position: existing?.position ?? product.offerings.length,
      isDefault,
      purchaseModel: offeringPurchaseModel,
      ...(offeringPurchaseModel === "subscription"
        ? { billingInterval: offeringBillingInterval }
        : {}),
      ...(existing?.trialDays !== undefined ? { trialDays: existing.trialDays } : {}),
      ...(existing?.licenseType ? { licenseType: existing.licenseType } : {}),
      deliveryType: offeringDeliveryType,
      deliveryConfig: deliveryConfigPayload,
      ...(serviceSteps && serviceSteps.length > 0 ? { serviceSteps } : {}),
      status: existing?.status ?? "active",
    });
    if (!upsertResult.ok) {
      toast.error(upsertResult.error.message);
      setSavingOffering(false);
      return;
    }
    const offeringId = upsertResult.data.offering.id;

    // `setOfferingPrices` replaces the whole price set — keep any other currency rows so editing
    // the entered-currency price doesn't silently delete them. The price is stored exactly as
    // entered; the server requires an INR base row, so one is derived only when none exists.
    const enteredMinor = Math.round(priceInr * 100);
    const otherPrices = (existing?.prices ?? []).filter(
      (p) => p.currency !== offeringPriceCurrency,
    );
    const needsInrBase =
      offeringPriceCurrency !== "INR" && !otherPrices.some((p) => p.currency === "INR");
    const priceResult = await setOfferingPrices({
      offeringId,
      prices: [
        { currency: offeringPriceCurrency, amountMinor: enteredMinor },
        ...(needsInrBase
          ? [
              {
                currency: "INR",
                amountMinor: convertWithTable(
                  enteredMinor,
                  offeringPriceCurrency,
                  "INR",
                  adminCfg.table,
                ),
              },
            ]
          : []),
        ...otherPrices,
      ],
    });
    if (!priceResult.ok) {
      toast.error(priceResult.error.message);
      setSavingOffering(false);
      return;
    }

    const methodsResult = await setOfferingPaymentMethods({
      offeringId,
      methods:
        existing?.paymentMethodValues && existing.paymentMethodValues.length > 0
          ? existing.paymentMethodValues
          : ["manual_upi", "manual_bank"],
    });
    if (!methodsResult.ok) {
      toast.error(methodsResult.error.message);
      setSavingOffering(false);
      return;
    }

    setSavingOffering(false);
    setAddOfferingOpen(false);
    setEditingOffering(null);
    toast.success(existing ? "Offering saved" : "Offering created");
    router.refresh();
  }

  async function deleteOfferingRow(offering: OfferingRow) {
    setRemovingOfferingId(offering.id);
    const result = await removeOffering({ offeringId: offering.id });
    setRemovingOfferingId(null);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(
      result.data.result === "deleted" ? "Offering deleted" : "Offering deactivated (has orders)",
    );
    router.refresh();
  }

  /**
   * Saves just the delivery-config fields for one offering, carrying every other field on the
   * row through unchanged (same full-replace caveat as `handleSaveOffering`).
   */
  async function saveDeliveryConfig(offering: OfferingRow, e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const provisioning = String(data.get("provisioning") ?? "manual") as "manual" | "automated";
    const updatePolicy = String(data.get("updatePolicy") ?? "all_free") as
      "all_free" | "during_access" | "major_paid";
    const downloadCapRaw = String(data.get("downloadCap") ?? "").trim();
    const accessMonthsRaw = String(data.get("accessMonths") ?? "").trim();
    const instructionsRaw = String(data.get("instructions") ?? "").trim();
    const repoUrl = String(data.get("repoUrl") ?? "").trim();
    const appUrl = String(data.get("appUrl") ?? "").trim();
    const customerHosted = data.get("customerHosted") === "on";

    const deliveryConfig: Record<string, unknown> = { provisioning, updatePolicy };
    if (downloadCapRaw) deliveryConfig.downloadCap = Number(downloadCapRaw);
    if (accessMonthsRaw) deliveryConfig.accessMonths = Number(accessMonthsRaw);
    if (instructionsRaw) deliveryConfig.instructionsJson = fromPlainText(instructionsRaw);
    if (repoUrl) deliveryConfig.repoUrl = repoUrl;
    if (appUrl) deliveryConfig.appUrl = appUrl;
    if (customerHosted) deliveryConfig.customerHosted = true;

    setSavingDeliveryFor(offering.id);
    const result = await saveOffering({
      productId,
      offeringId: offering.id,
      name: offering.name,
      slug: offering.slug,
      position: offering.position,
      isDefault: offering.isDefault,
      purchaseModel: offering.purchaseModel,
      ...(offering.billingInterval ? { billingInterval: offering.billingInterval } : {}),
      ...(offering.trialDays !== undefined ? { trialDays: offering.trialDays } : {}),
      ...(offering.licenseType ? { licenseType: offering.licenseType } : {}),
      deliveryType: offering.deliveryType,
      deliveryConfig,
      ...(offering.serviceSteps && offering.serviceSteps.length > 0
        ? { serviceSteps: offering.serviceSteps }
        : {}),
      status: offering.status,
    });
    setSavingDeliveryFor(null);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success("Delivery config saved");
    router.refresh();
  }

  function mediaKindFor(mime: string): "image" | "video_file" | "presentation" | "attachment" {
    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("video/")) return "video_file";
    if (mime === "application/pdf") return "presentation";
    return "attachment";
  }
  function uploadPurposeFor(mime: string): string {
    if (mime.startsWith("image/")) return "product_image";
    if (mime.startsWith("video/")) return "product_video";
    if (mime === "application/pdf") return "product_presentation";
    return "product_attachment";
  }

  function onMediaFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPendingMediaFile(file);
    setPendingMediaAlt("");
  }

  async function confirmMediaUpload() {
    const file = pendingMediaFile;
    if (!file) return;
    const kind = mediaKindFor(file.type);
    setUploadingMedia(true);
    try {
      const { uploadMediaFile } = await import("@/lib/admin/media-upload");
      const uploaded = await uploadMediaFile(file, uploadPurposeFor(file.type));
      const result = await attachProductMedia({
        productId,
        kind,
        mediaId: uploaded.mediaId,
        alt: pendingMediaAlt.trim(),
        position: product.media.length,
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success("Media attached");
      setPendingMediaFile(null);
      setPendingMediaAlt("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploadingMedia(false);
    }
  }

  async function removeMedia(productMediaId: string) {
    setRemovingMediaId(productMediaId);
    const result = await detachProductMedia({ productId, productMediaId });
    setRemovingMediaId(null);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success("Media removed");
    router.refresh();
  }

  /** Swaps `index` with `index + dir` and persists the full new order (`reorderProductMedia`
   *  takes the complete ordered id list, not a single move). */
  async function moveMedia(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= product.media.length) return;
    const next = [...product.media];
    const tmp = next[index];
    const swap = next[target];
    if (!tmp || !swap) return;
    next[index] = swap;
    next[target] = tmp;
    setReorderingMedia(true);
    const result = await reorderProductMedia({
      productId,
      productMediaIds: next.map((m) => m.id),
    });
    setReorderingMedia(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    router.refresh();
  }

  function addFaq() {
    setFaqs((l) => [
      ...l,
      {
        id: `new-${Date.now()}`,
        question: "",
        answer: "",
        scope: "product",
        published: true,
        isNew: true,
      },
    ]);
  }
  function updateFaq(id: string, patch: Partial<FaqItem>) {
    setFaqs((l) => l.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  }
  async function saveFaqAt(index: number) {
    const item = faqs[index];
    if (!item) return;
    if (item.question.trim().length === 0 || item.answer.trim().length === 0) {
      toast.error("Question and answer are required.");
      return;
    }
    const result = await saveProductFaq({
      productId,
      faqId: item.isNew ? undefined : item.id,
      question: item.question.trim(),
      answerJson: fromPlainText(item.answer),
      position: index,
    });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setFaqs(
      result.data.faqs.map((f) => ({
        id: f.id,
        question: f.question,
        answer: toPlainText(f.answer as never),
        scope: "product",
        published: true,
      })),
    );
    toast.success("FAQ saved");
    router.refresh();
  }
  async function deleteFaqAt(index: number) {
    const item = faqs[index];
    if (!item) return;
    if (item.isNew) {
      setFaqs((l) => l.filter((_, i) => i !== index));
      return;
    }
    const result = await removeProductFaq({ productId, faqId: item.id });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setFaqs(
      result.data.faqs.map((f) => ({
        id: f.id,
        question: f.question,
        answer: toPlainText(f.answer as never),
        scope: "product",
        published: true,
      })),
    );
    toast.success("FAQ deleted");
    router.refresh();
  }
  async function moveFaq(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= faqs.length) return;
    if (faqs[index]?.isNew || faqs[target]?.isNew) {
      toast.error("Save the new FAQ before reordering.");
      return;
    }
    const next = [...faqs];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    const result = await reorderProductFaqsList({ productId, faqIds: next.map((f) => f.id) });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setFaqs(next);
    router.refresh();
  }

  function addTestimonial() {
    setTestimonials((l) => [
      ...l,
      {
        id: `new-${Date.now()}`,
        quote: "",
        author: "",
        title: undefined,
        company: undefined,
        context: "product",
        published: false,
        isNew: true,
      },
    ]);
  }
  function updateTestimonial(id: string, patch: Partial<TestimonialItem>) {
    setTestimonials((l) => l.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }
  async function saveTestimonialAt(index: number) {
    const item = testimonials[index];
    if (!item) return;
    if (item.author.trim().length === 0 || item.quote.trim().length === 0) {
      toast.error("Author and quote are required.");
      return;
    }
    const result = await saveProductTestimonial({
      productId,
      id: item.isNew ? undefined : item.id,
      authorName: item.author.trim(),
      authorTitle: item.title?.trim() || undefined,
      company: item.company?.trim() || undefined,
      quote: item.quote.trim(),
      position: index,
      published: item.published,
    });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    // `upsertProductTestimonial` returns the base `ProductTestimonialView[]` (no `published`,
    // that's only on `ProductAdminGraph.testimonials`), so the saved list can't be trusted for
    // publish state — keep this row's local fields, just adopt the server id / drop `isNew`.
    const saved = result.data.testimonials[index];
    setTestimonials((l) =>
      l.map((t, j) => (j === index ? { ...t, id: saved?.id ?? t.id, isNew: undefined } : t)),
    );
    toast.success("Testimonial saved");
    router.refresh();
  }
  async function deleteTestimonialAt(index: number) {
    const item = testimonials[index];
    if (!item) return;
    if (item.isNew) {
      setTestimonials((l) => l.filter((_, i) => i !== index));
      return;
    }
    const result = await removeProductTestimonial({ productId, id: item.id });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setTestimonials((l) => l.filter((_, i) => i !== index));
    toast.success("Testimonial deleted");
    router.refresh();
  }

  return (
    <div className="-mx-4 -mt-6 lg:-mx-6">
      <header className="sticky top-[calc(var(--admin-top)+3.5rem)] z-(--ck-z-sticky) flex flex-wrap items-center gap-3 border-b border-border bg-canvas px-4 py-3 lg:px-6">
        <Button asChild variant="ghost" size="sm">
          <Link href={listHref}>
            <ArrowLeftIcon aria-hidden /> Products
          </Link>
        </Button>
        <h1 className="text-h3">{isNew ? "New product" : product.name}</h1>
        {!isNew ? <StatusBadge kind="products.status" value={product.status} /> : null}
        {product.approval && product.approval.status === "pending" ? (
          <Link href={approvalsHref}>
            <StatusBadge kind="approval_requests.status" value="pending" size="sm" />
          </Link>
        ) : null}
        {!isNew ? (
          <span className="text-caption text-fg-muted" aria-live="polite">
            Saved{" "}
            {product.savedAgoSeconds < 60
              ? `${product.savedAgoSeconds} s`
              : product.savedAgoSeconds < 3600
                ? `${Math.round(product.savedAgoSeconds / 60)} min`
                : `${Math.round(product.savedAgoSeconds / 3600)} h`}{" "}
            ago
          </span>
        ) : null}
        <span className="ml-auto flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled
            title="Preview is not available yet: view the product on the public site once published"
          >
            <ExternalLinkIcon aria-hidden /> Preview
          </Button>
          {!isNew ? (
            <Button size="sm" onClick={() => setTab("publish")}>
              {product.status === "published" ? "Schedule update" : "Submit for approval"}
            </Button>
          ) : null}
          {!isNew ? (
            <RowActions
              label="More product actions"
              actions={[
                {
                  label: "Unpublish",
                  disabled: product.status !== "published",
                  onSelect: () => {
                    setLifecycleReason("");
                    setLifecycleDialog("unpublish");
                  },
                },
                {
                  label: "Request archive",
                  disabled: product.status === "archived",
                  onSelect: () => {
                    setLifecycleReason("");
                    setLifecycleDialog("archive");
                  },
                },
                {
                  label: "Request delete",
                  destructive: true,
                  disabled: product.orderCount > 0,
                  onSelect: () => {
                    setLifecycleReason("");
                    setLifecycleDialog("delete");
                  },
                },
              ]}
            />
          ) : null}
        </span>
      </header>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as TabKey)}
        orientation="vertical"
        className="gap-6 px-4 py-6 lg:px-6"
      >
        <TabsList
          aria-label="Product editor sections"
          className="sticky top-[calc(var(--admin-top)+3.5rem+7rem)] h-fit w-[220px] shrink-0 flex-col items-stretch self-start bg-transparent p-0"
        >
          {TABS.map(([key, label], i) => {
            const disabled = isNew && key !== "basics";
            return (
              <TabsTrigger
                key={key}
                value={key}
                disabled={disabled}
                title={disabled ? "Save the basics first" : undefined}
                className="justify-start gap-2 data-[state=active]:bg-accent-soft data-[state=active]:text-accent-text"
                aria-label={`${label}, ${complete[key] ? "complete" : "incomplete"}`}
              >
                <span className="w-5 font-mono text-caption text-fg-subtle">{i + 1}</span>
                <span className="flex-1 truncate text-left">{label}</span>
                {complete[key] ? (
                  <CheckIcon aria-hidden className="size-4 text-success" />
                ) : (
                  <CircleIcon aria-hidden className="size-3 text-fg-subtle" />
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <div className="min-w-0 max-w-[960px] flex-1 tv:max-w-[1100px]">
          {isNew ? (
            <Banner tone="info" className="mb-4">
              Save basics first — the other tabs unlock after the first save.
            </Banner>
          ) : null}

          <TabsContent value="basics" className="space-y-5">
            <form onSubmit={saveBasics} className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="p-name" label="Name" required>
                  <Input
                    id="p-name"
                    name="name"
                    defaultValue={product.name}
                    required
                    aria-required
                    onChange={
                      isNew
                        ? (e) => {
                            if (!slugEdited) setSlug(slugify(e.target.value));
                          }
                        : undefined
                    }
                  />
                </Field>
                <Field
                  id="p-slug"
                  label="Slug"
                  required
                  hint={
                    product.status === "published" && slug !== product.slug
                      ? "The old slug will redirect (301)."
                      : "Auto-generated from the name; editable."
                  }
                >
                  <Input
                    id="p-slug"
                    name="slug"
                    maxLength={SLUG_MAX}
                    value={slug}
                    onChange={(e) => {
                      setSlug(e.target.value);
                      setSlugEdited(true);
                    }}
                    className="font-mono"
                  />
                </Field>
              </div>
              <Field
                id="p-short"
                label="Short description"
                required
                hint={`${product.shortDescription.length}/160`}
              >
                <Textarea
                  id="p-short"
                  name="shortDescription"
                  defaultValue={product.shortDescription}
                  maxLength={160}
                  rows={2}
                />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="p-category" label="Category">
                  <Select name="categoryId" defaultValue={product.categoryId ?? "none"}>
                    <SelectTrigger id="p-category">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Uncategorized</SelectItem>
                      {categoryOptions.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field id="p-tags" label="Tags" hint="Enter to add, click × to remove.">
                  <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2 py-1">
                    {tags.map((t) => (
                      <Badge key={t} tone="neutral" className="gap-1 pr-1">
                        {t}
                        <button
                          type="button"
                          aria-label={`Remove tag ${t}`}
                          onClick={() => setTags((l) => l.filter((x) => x !== t))}
                          className="grid size-4 place-items-center rounded-full hover:bg-danger-soft hover:text-danger"
                        >
                          ×
                        </button>
                      </Badge>
                    ))}
                    <Input
                      id="p-tags"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addTag();
                        }
                      }}
                      placeholder="Add tag"
                      className="h-7 w-32 border-0 px-1"
                    />
                  </div>
                </Field>
              </div>
              {!isNew ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field id="p-status" label="Status">
                    <Input id="p-status" readOnly value={product.status} />
                  </Field>
                  <Field id="p-version" label="Current version">
                    <Input
                      id="p-version"
                      readOnly
                      value={product.currentVersion}
                      className="font-mono"
                    />
                  </Field>
                </div>
              ) : null}
              <fieldset className="space-y-3" disabled={isNew}>
                <legend className="text-body-sm font-semibold">
                  Flags{isNew ? " (set after creating the product)" : ""}
                </legend>
                {FLAGS.map((f) => (
                  <div key={f.key} className="flex items-start gap-3">
                    <Switch
                      id={`flag-${f.key}`}
                      checked={flags.has(f.key)}
                      onCheckedChange={(v) =>
                        setFlags((prev) => {
                          const n = new Set(prev);
                          if (v) n.add(f.key);
                          else n.delete(f.key);
                          return n;
                        })
                      }
                    />
                    <div>
                      <Label htmlFor={`flag-${f.key}`}>{f.label}</Label>
                      <p className="text-caption text-fg-muted">{f.hint}</p>
                    </div>
                  </div>
                ))}
              </fieldset>
              <Button
                type="submit"
                disabled={savingTab === "basics"}
                loading={savingTab === "basics"}
              >
                {isNew ? "Create product" : "Save changes"}
              </Button>
              {isNew && savingTab === "basics" ? (
                <p className="text-caption text-fg-muted" aria-live="polite">
                  Creating your product — this can take several seconds on a cold start, please
                  don&apos;t click again.
                </p>
              ) : null}
            </form>
          </TabsContent>

          <TabsContent value="content" className="space-y-5">
            <form onSubmit={saveContent} className="space-y-5">
              <RichTextField
                id="p-desc"
                name="description"
                label="Rich description"
                required
                defaultValue={product.description}
                rows={6}
              />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <ListEditor
                  id="p-list-Features"
                  label="Features"
                  items={features}
                  onChange={setFeatures}
                />
                <ListEditor
                  id="p-list-Benefits"
                  label="Benefits"
                  items={benefits}
                  onChange={setBenefits}
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  id="p-industry"
                  label="Industry"
                  optional
                  hint="Industry tagging for this product."
                >
                  <Input
                    id="p-industry"
                    placeholder="Add industries"
                    disabled
                    title="Not available yet"
                  />
                </Field>
                <Field id="p-tech" label="Tech stack" hint="Enter to add, click × to remove.">
                  <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2 py-1">
                    {techStack.map((t) => (
                      <Badge key={t} tone="accent" className="gap-1 pr-1">
                        {t}
                        <button
                          type="button"
                          aria-label={`Remove ${t}`}
                          onClick={() => setTechStack((l) => l.filter((x) => x !== t))}
                          className="grid size-4 place-items-center rounded-full hover:bg-danger-soft"
                        >
                          ×
                        </button>
                      </Badge>
                    ))}
                    <Input
                      id="p-tech"
                      value={newTech}
                      onChange={(e) => setNewTech(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addTech();
                        }
                      }}
                      placeholder="Add"
                      className="h-7 w-24 border-0 px-1"
                    />
                  </div>
                </Field>
              </div>
              <Field
                id="p-req"
                label="Requirements"
                optional
                hint="System or technical requirements."
              >
                <Textarea id="p-req" rows={3} disabled title="Not available yet" />
              </Field>
              <Field
                id="p-demo"
                label="Live demo URL"
                optional
                hint={
                  flags.has("is_unlisted")
                    ? undefined
                    : "Shown as “Try the demo” on the product page."
                }
              >
                <Input
                  id="p-demo"
                  name="liveDemoUrl"
                  type="url"
                  defaultValue={product.liveDemoUrl}
                />
              </Field>
              {flags.has("is_unlisted") ? (
                <Banner tone="warning">
                  A live-demo URL of an unlisted product is public once known.
                </Banner>
              ) : null}
              <Button type="submit" disabled={savingTab === "content"}>
                Save content
              </Button>
            </form>
          </TabsContent>

          <TabsContent value="media" className="space-y-5">
            <p className="text-body-sm text-fg-muted">
              All media appears in the gallery on the product page. The first image (top of the
              list) is the product&apos;s cover: it is also shown on product cards on the home page,
              /products, search results, the blog, wishlists, purchases and checkout.
            </p>
            <input
              ref={mediaFileInputRef}
              type="file"
              className="sr-only"
              accept="image/*,video/mp4,video/webm,video/quicktime,.mov,application/pdf"
              onChange={onMediaFileChosen}
            />
            <div className="rounded-lg border-2 border-dashed border-border-strong p-8 text-center">
              <UploadIcon aria-hidden className="mx-auto size-8 text-fg-subtle" />
              <p className="mt-2 text-body">
                Images, video (≤ 200 MB) or a presentation PDF. Alt text is required for images.
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => mediaFileInputRef.current?.click()}
              >
                Choose file
              </Button>
            </div>
            {pendingMediaFile ? (
              <div className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-surface p-3">
                <span className="font-mono text-body-sm">{pendingMediaFile.name}</span>
                {mediaKindFor(pendingMediaFile.type) === "image" ? (
                  <Field id="pending-alt" label="Alt text (optional)" className="min-w-48 flex-1">
                    <Input
                      id="pending-alt"
                      value={pendingMediaAlt}
                      onChange={(e) => setPendingMediaAlt(e.target.value)}
                      required
                    />
                  </Field>
                ) : null}
                <Button size="sm" onClick={confirmMediaUpload} loading={uploadingMedia}>
                  Upload &amp; attach
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPendingMediaFile(null)}
                  disabled={uploadingMedia}
                >
                  Cancel
                </Button>
              </div>
            ) : null}
            <div className="space-y-1">
              <div className="flex justify-between text-caption text-fg-muted">
                <span>Storage</span>
                <span className="font-mono tnum">
                  {product.storageUsedMb} MB / {product.storageCapMb} MB
                </span>
              </div>
              <Progress
                value={(product.storageUsedMb / product.storageCapMb) * 100}
                aria-label="Storage used"
              />
            </div>
            <ul className="space-y-2">
              {product.media.map((m, i) => (
                <li
                  key={m.id}
                  className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface p-3"
                >
                  <GripVerticalIcon aria-hidden className="size-4 shrink-0 text-fg-subtle" />
                  {m.kind === "image" || m.kind === "screenshot" || m.kind === "gallery" ? (
                    m.url ? (
                      <img
                        src={m.url}
                        alt={m.alt ?? ""}
                        data-testid="media-preview-image"
                        className="size-12 rounded-sm bg-elevated object-cover"
                      />
                    ) : (
                      <span className="grid size-12 place-items-center rounded-sm bg-elevated text-caption text-fg-subtle">
                        No image
                      </span>
                    )
                  ) : m.kind === "video_embed" || m.kind === "video_file" ? (
                    <a
                      href={m.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open video ${m.fileName}`}
                      className="grid size-12 place-items-center rounded-sm bg-elevated text-fg-subtle hover:text-fg"
                    >
                      <PlayIcon aria-hidden className="size-5" />
                    </a>
                  ) : m.kind === "presentation" ? (
                    <>
                      <iframe
                        src={`/api/files/product-media/${m.mediaId}`}
                        title={`PDF preview: ${m.fileName}`}
                        data-testid="media-preview-pdf"
                        className="h-24 w-32 rounded-sm bg-elevated"
                      />
                      <a
                        href={`/api/files/product-media/${m.mediaId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${m.fileName}`}
                        className="text-caption font-medium text-accent hover:underline"
                      >
                        Open PDF
                      </a>
                    </>
                  ) : (
                    <a
                      href={m.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${m.fileName}`}
                      className="grid size-12 place-items-center rounded-sm bg-elevated text-caption font-medium text-accent hover:underline"
                    >
                      File
                    </a>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-body-sm">{m.fileName}</span>
                    <span className="block text-caption text-fg-muted">
                      {m.kind === "image" || m.kind === "screenshot" || m.kind === "gallery"
                        ? "Image"
                        : m.kind === "video_embed" || m.kind === "video_file"
                          ? "Video"
                          : m.kind === "presentation"
                            ? "PDF"
                            : "Attachment"}{" "}
                      ({m.kind})
                    </span>
                  </span>
                  {m.alt ? (
                    <span className="w-64 truncate text-caption text-fg-muted">Alt: {m.alt}</span>
                  ) : null}
                  <RowActions
                    label={`Actions for ${m.fileName}`}
                    actions={[
                      {
                        label: "Move up",
                        disabled: i === 0 || reorderingMedia,
                        onSelect: () => moveMedia(i, -1),
                      },
                      {
                        label: "Move down",
                        disabled: i === product.media.length - 1 || reorderingMedia,
                        onSelect: () => moveMedia(i, 1),
                      },
                      {
                        label: "Remove",
                        destructive: true,
                        separatorBefore: true,
                        disabled: removingMediaId === m.id,
                        onSelect: () => removeMedia(m.id),
                      },
                    ]}
                  />
                </li>
              ))}
              {product.media.length === 0 ? (
                <li className="text-body-sm text-fg-muted">No media yet.</li>
              ) : null}
            </ul>
          </TabsContent>

          <TabsContent value="offerings" className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-body-sm text-fg-muted">
                “Offering”, never “plan” or “tier”. Prices are stored in minor units per enabled
                currency. New offerings default to manual UPI/bank payment and manual provisioning —
                edit delivery config and extra currencies later.
              </p>
              <Button size="sm" onClick={() => openOfferingDialog(null)}>
                <PlusIcon aria-hidden /> Add offering
              </Button>
            </div>
            <Dialog
              open={addOfferingOpen}
              onOpenChange={(o) => {
                setAddOfferingOpen(o);
                if (!o) setEditingOffering(null);
              }}
            >
              <DialogContent>
                <form onSubmit={handleSaveOffering}>
                  <DialogHeader>
                    <DialogTitle>
                      {editingOffering ? `Edit ${editingOffering.name}` : "Add offering"}
                    </DialogTitle>
                    <DialogDescription>
                      The price is stored in the currency you pick (default: the INR base). Other
                      currencies are converted from INR at the live rate unless you set an explicit
                      price for them here. Refine delivery config from the Delivery config tab.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 py-4">
                    <Field id="off-name" label="Name">
                      <Input
                        id="off-name"
                        name="offeringName"
                        defaultValue={editingOffering?.name ?? ""}
                        required
                        maxLength={120}
                      />
                    </Field>
                    <div className="grid grid-cols-[1fr_7rem] gap-3">
                      <Field id="off-price" label={`Price (${offeringPriceCurrency})`}>
                        <Input
                          id="off-price"
                          key={offeringPriceCurrency}
                          name="offeringPrice"
                          type="number"
                          min="1"
                          step="0.01"
                          defaultValue={(() => {
                            const minor = editingOffering
                              ? offeringPriceDefault(editingOffering, offeringPriceCurrency)
                              : undefined;
                            return minor === undefined ? undefined : minor / 100;
                          })()}
                          required
                        />
                      </Field>
                      <Field id="off-price-currency" label="Currency">
                        <Select
                          value={offeringPriceCurrency}
                          onValueChange={(v) => setOfferingPriceCurrency(v as Currency)}
                        >
                          <SelectTrigger id="off-price-currency">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CURRENCIES.map((c) => (
                              <SelectItem key={c} value={c}>
                                {c}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Field id="off-model" label="Purchase model">
                        <Select
                          value={offeringPurchaseModel}
                          onValueChange={(v) =>
                            setOfferingPurchaseModel(v as (typeof PURCHASE_MODELS)[number])
                          }
                        >
                          <SelectTrigger id="off-model">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {PURCHASE_MODELS.map((m) => (
                              <SelectItem key={m} value={m}>
                                {PURCHASE_MODEL_LABEL[m]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field id="off-delivery" label="Delivery type">
                        <Select
                          value={offeringDeliveryType}
                          onValueChange={(v) =>
                            setOfferingDeliveryType(v as (typeof DELIVERY_TYPES)[number])
                          }
                        >
                          <SelectTrigger id="off-delivery">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {DELIVERY_TYPES.map((d) => (
                              <SelectItem key={d} value={d}>
                                {DELIVERY_TYPE_LABEL[d]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>
                    {offeringPurchaseModel === "subscription" ? (
                      <Field id="off-interval" label="Billing interval">
                        <Select
                          value={offeringBillingInterval}
                          onValueChange={(v) =>
                            setOfferingBillingInterval(v as (typeof BILLING_INTERVALS)[number])
                          }
                        >
                          <SelectTrigger id="off-interval">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {BILLING_INTERVALS.map((b) => (
                              <SelectItem key={b} value={b}>
                                {b}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    ) : null}
                  </div>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button type="button" variant="ghost">
                        Cancel
                      </Button>
                    </DialogClose>
                    <Button type="submit" loading={savingOffering}>
                      {editingOffering ? "Save offering" : "Create offering"}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
            <div className="rounded-lg border border-border bg-surface">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Purchase model</TableHead>
                    <TableHead>Interval</TableHead>
                    <TableHead className="text-right">Base price</TableHead>
                    <TableHead>Methods</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Default</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {product.offerings.map((o) => (
                    <TableRow key={o.id}>
                      <TableCell className="font-medium">{o.name}</TableCell>
                      <TableCell>
                        <StatusBadge
                          kind="offerings.purchase_model"
                          value={o.purchaseModel}
                          size="sm"
                        />
                      </TableCell>
                      <TableCell>
                        {o.billingInterval ? (
                          <StatusBadge
                            kind="offerings.billing_interval"
                            value={o.billingInterval}
                            size="sm"
                          />
                        ) : (
                          <span className="text-fg-subtle">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-mono tnum">
                        {o.purchaseModel === "custom_quote" ? "Quote" : money(o.basePrice)}
                        {mismatchedPriceRows(o.prices, adminCfg.table).map((m) => (
                          <span
                            key={m.currency}
                            role="status"
                            className="block text-caption text-warning"
                          >
                            {m.currency} price{" "}
                            {nativeMoney({ amountMinor: m.amountMinor, currency: m.currency })} is
                            far from the INR price (≈{" "}
                            {nativeMoney({ amountMinor: m.expectedMinor, currency: m.currency })})
                          </span>
                        ))}
                        {o.compareAt ? (
                          <span className="block text-caption text-fg-subtle line-through">
                            {money(o.compareAt)}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-fg-muted">
                        {o.methods.map((m) => (m === "upi" ? "UPI" : "Bank")).join(" · ")}
                      </TableCell>
                      <TableCell>
                        <StatusBadge kind="offerings.status" value={o.status} size="sm" />
                      </TableCell>
                      <TableCell>{o.isDefault ? "★ Default" : ""}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end">
                          <RowActions
                            label={`Actions for offering ${o.name}`}
                            actions={[
                              { label: "Edit", onSelect: () => openOfferingDialog(o) },
                              {
                                label: "Delete",
                                destructive: true,
                                separatorBefore: true,
                                disabled: removingOfferingId === o.id,
                                onSelect: () => deleteOfferingRow(o),
                              },
                            ]}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="text-caption text-fg-muted">
              Delete is blocked when entitlements exist — deactivate instead.
            </p>
          </TabsContent>

          <TabsContent value="delivery" className="space-y-4">
            <Banner tone="neutral">
              Delivery type and purchase model are set from the Offerings tab — this tab only covers
              how access, updates and instructions work after purchase.
            </Banner>
            <Accordion type="multiple" defaultValue={[product.offerings[0]?.id ?? ""]}>
              {product.offerings.map((o) => (
                <AccordionItem key={o.id} value={o.id}>
                  <AccordionTrigger>
                    <span className="flex items-center gap-2">
                      {o.name}{" "}
                      <StatusBadge
                        kind="offerings.delivery_type"
                        value={o.deliveryType}
                        size="sm"
                      />
                    </span>
                  </AccordionTrigger>
                  <AccordionContent>
                    <DeliveryHowItWorks
                      deliveryType={o.deliveryType}
                      provisioning={o.deliveryConfig.provisioning}
                      hasReleaseFile={versions.some((v) => v.files > 0)}
                      onOpenVersions={() => setTab("versions")}
                    />
                    <form className="space-y-4" onSubmit={(e) => void saveDeliveryConfig(o, e)}>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Field id={`dl-type-${o.id}`} label="Delivery type">
                          <Input
                            id={`dl-type-${o.id}`}
                            readOnly
                            value={DELIVERY_TYPE_LABEL[o.deliveryType]}
                          />
                        </Field>
                        <Field id={`dl-model-${o.id}`} label="Purchase model">
                          <Input
                            id={`dl-model-${o.id}`}
                            readOnly
                            value={PURCHASE_MODEL_LABEL[o.purchaseModel]}
                          />
                        </Field>
                        <Field id={`dl-prov-${o.id}`} label="Provisioning">
                          <Select name="provisioning" defaultValue={o.deliveryConfig.provisioning}>
                            <SelectTrigger id={`dl-prov-${o.id}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {PROVISIONING_MODES.map((p) => (
                                <SelectItem key={p} value={p}>
                                  {p === "manual" ? "Manual" : "Automated"}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field id={`dl-policy-${o.id}`} label="Update policy">
                          <Select name="updatePolicy" defaultValue={o.deliveryConfig.updatePolicy}>
                            <SelectTrigger id={`dl-policy-${o.id}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {UPDATE_POLICIES.map((p) => (
                                <SelectItem key={p} value={p}>
                                  {UPDATE_POLICY_LABEL[p]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field
                          id={`dl-access-${o.id}`}
                          label="Access months"
                          optional
                          hint="Leave blank for lifetime access."
                        >
                          <Input
                            id={`dl-access-${o.id}`}
                            name="accessMonths"
                            type="number"
                            min="1"
                            max="600"
                            defaultValue={o.deliveryConfig.accessMonths ?? ""}
                          />
                        </Field>
                        {o.deliveryType === "download" ? (
                          <Field
                            id={`dl-cap-${o.id}`}
                            label="Download cap"
                            optional
                            hint="Max downloads per entitlement."
                          >
                            <Input
                              id={`dl-cap-${o.id}`}
                              name="downloadCap"
                              type="number"
                              min="1"
                              max="1000"
                              defaultValue={o.deliveryConfig.downloadCap ?? ""}
                            />
                          </Field>
                        ) : null}
                        {HOSTED_DELIVERY_TYPES.has(o.deliveryType) ? (
                          <>
                            <Field id={`dl-repo-${o.id}`} label="Repo URL" optional>
                              <Input
                                id={`dl-repo-${o.id}`}
                                name="repoUrl"
                                type="url"
                                defaultValue={o.deliveryConfig.repoUrl ?? ""}
                              />
                            </Field>
                            <Field id={`dl-app-${o.id}`} label="App URL" optional>
                              <Input
                                id={`dl-app-${o.id}`}
                                name="appUrl"
                                type="url"
                                defaultValue={o.deliveryConfig.appUrl ?? ""}
                              />
                            </Field>
                          </>
                        ) : null}
                      </div>
                      {o.deliveryType === "hosted" ? (
                        <div className="flex items-center gap-3">
                          <Switch
                            id={`dl-customer-hosted-${o.id}`}
                            name="customerHosted"
                            defaultChecked={o.deliveryConfig.customerHosted ?? false}
                          />
                          <Label htmlFor={`dl-customer-hosted-${o.id}`}>
                            Customer supplies the hosting target
                          </Label>
                        </div>
                      ) : null}
                      <Field
                        id={`dl-instructions-${o.id}`}
                        label="Instructions"
                        optional
                        hint="Shown to the customer after purchase."
                      >
                        <Textarea
                          id={`dl-instructions-${o.id}`}
                          name="instructions"
                          rows={3}
                          defaultValue={o.deliveryConfig.instructionsText ?? ""}
                        />
                      </Field>
                      <Button type="submit" size="sm" loading={savingDeliveryFor === o.id}>
                        Save delivery config
                      </Button>
                    </form>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </TabsContent>

          <TabsContent value="ownership" className="space-y-5">
            <Banner tone="neutral">
              Ownership is never visible to buyers. Percentages shown with two decimals; stored as
              basis points.
            </Banner>
            {pendingOwnership ? (
              <Banner tone="warning" title="Proposal awaiting approval">
                v{pendingOwnership.version} ·{" "}
                {splitSummary({
                  companyCutBps: pendingOwnership.companyCutBps,
                  lines: pendingOwnership.lines,
                })}{" "}
                · approver {approvers[0]}
              </Banner>
            ) : null}
            {active ? (
              <div className="rounded-lg border border-border bg-surface p-4">
                <div className="mb-3 flex items-center gap-2">
                  <h2 className="text-h4">Active split · v{active.version}</h2>
                  <StatusBadge kind="product_ownerships.status" value="active" size="sm" />
                  <span className="text-caption text-fg-muted">
                    effective from {formatDate(active.effectiveFrom)}
                  </span>
                </div>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <dt className="text-caption text-fg-muted">Company cut</dt>
                    <dd className="font-mono text-body tnum">
                      {percentFromBps(active.companyCutBps)}
                    </dd>
                  </div>
                  {active.lines.map((l) => (
                    <div key={l.partnerId}>
                      <dt className="text-caption text-fg-muted">{l.partnerName}</dt>
                      <dd className="font-mono text-body tnum">{percentFromBps(l.bps)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
            <div className="rounded-lg border border-border bg-surface">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Version</TableHead>
                    <TableHead>Split</TableHead>
                    <TableHead>Effective</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {product.ownership.map((o) => (
                    <TableRow key={o.version}>
                      <TableCell className="font-mono">v{o.version}</TableCell>
                      <TableCell>
                        {splitSummary({ companyCutBps: o.companyCutBps, lines: o.lines })}
                      </TableCell>
                      <TableCell>{formatDate(o.effectiveFrom)}</TableCell>
                      <TableCell>
                        <StatusBadge kind="product_ownerships.status" value={o.status} size="sm" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {proposing && product.partners.length > 0 ? (
              <ProposeSplitForm
                split={split}
                onChange={setSplit}
                partners={product.partners}
                approvers={approvers}
                onCancel={() => setProposing(false)}
                onSubmit={submitOwnershipProposal}
              />
            ) : (
              <Button
                variant="secondary"
                onClick={() =>
                  product.partners.length === 0
                    ? void proposeSplit({ companyCutBps: 10000, lines: [] }, "")
                    : setProposing(true)
                }
                disabled={Boolean(pendingOwnership)}
              >
                {product.partners.length === 0
                  ? "Propose company-owned (100%)"
                  : "Propose new split"}
              </Button>
            )}
          </TabsContent>

          <TabsContent value="seo" className="space-y-5">
            <form onSubmit={saveSeo} className="space-y-5">
              <SeoLimitField
                id="seo-title"
                name="seoTitle"
                label="SEO title"
                defaultValue={product.seo.title}
                hint={SEO_TITLE_HINT}
                max={SEO_TITLE_MAX}
              />
              <SeoLimitField
                id="seo-desc"
                name="seoDescription"
                label="Meta description"
                defaultValue={product.seo.description}
                hint={SEO_DESCRIPTION_HINT}
                max={SEO_DESCRIPTION_MAX}
                multiline
              />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="seo-canonical" label="Canonical URL" optional>
                  <Input
                    id="seo-canonical"
                    name="canonicalUrl"
                    type="url"
                    defaultValue={product.seo.canonical}
                  />
                </Field>
                <Field id="seo-og" label="OG image override" optional>
                  <Select name="ogImageMediaId" defaultValue="none">
                    <SelectTrigger id="seo-og">
                      <SelectValue placeholder="Use cover image" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Use cover image</SelectItem>
                      {product.media
                        .filter((m) => m.kind === "image" || m.kind === "screenshot")
                        .map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            {m.fileName}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox id="seo-noindex" checked={flags.has("is_unlisted")} disabled />
                <Label htmlFor="seo-noindex">noindex (automatic for unlisted products)</Label>
              </div>
              <SeoPreview
                input={productSeo({
                  slug: product.slug || "slug",
                  name: product.name,
                  shortDescription: product.shortDescription,
                  seoTitle: product.seo.title,
                  seoDescription: product.seo.description,
                })}
              />
              <div className="space-y-1">
                <p className="text-body-sm font-semibold">JSON-LD preview</p>
                <pre className="overflow-auto rounded-md bg-canvas p-3 font-mono text-caption text-fg-muted">{`{ "@type": "Product", "name": "${product.name}" }`}</pre>
              </div>
              <Button type="submit" disabled={savingTab === "seo"}>
                Save SEO
              </Button>
            </form>
          </TabsContent>

          <TabsContent value="blog" className="space-y-5">
            <form onSubmit={saveBlog} className="space-y-5">
              <div className="flex items-center gap-2">
                <StatusBadge kind="product_blogs.status" value={product.blog.status} />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleBlogPublishToggle}
                  disabled={blogPublishing || isNew}
                >
                  {product.blog.status === "published" ? "Unpublish blog" : "Publish blog"}
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="blog-title" label="Title">
                  <Input id="blog-title" name="blogTitle" defaultValue={product.blog.title} />
                </Field>
                <Field id="blog-slug" label="Slug">
                  <Input
                    id="blog-slug"
                    name="blogSlug"
                    defaultValue={product.blog.slug}
                    className="font-mono"
                  />
                </Field>
              </div>
              <Field id="blog-excerpt" label="Excerpt">
                <Textarea
                  id="blog-excerpt"
                  name="blogExcerpt"
                  defaultValue={product.blog.excerpt}
                  rows={2}
                />
              </Field>
              <RichTextField
                id="blog-body"
                name="blogBody"
                label="Body"
                defaultValue={product.blog.body}
              />
              <div className="space-y-2">
                <Label>Cover image</Label>
                <p className="text-caption text-fg-muted">
                  Shown on this post&apos;s card on /blog and the home page blog section, and as the
                  wide banner at the top of the post.
                </p>
                <div className="flex items-center gap-3">
                  {blogCover.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={blogCover.url} alt="" className="h-16 w-16 rounded-md object-cover" />
                  ) : null}
                  <input
                    ref={blogCoverInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleBlogCoverChosen}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={blogCoverUploading}
                    onClick={() => blogCoverInputRef.current?.click()}
                  >
                    <UploadIcon aria-hidden />
                    {blogCoverUploading ? "Uploading…" : "Upload cover"}
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SeoLimitField
                  id="blog-seo-title"
                  name="blogSeoTitle"
                  label="SEO title"
                  optional
                  defaultValue={product.blog.seoTitle}
                  hint={SEO_TITLE_HINT}
                  max={SEO_TITLE_MAX}
                />
                <SeoLimitField
                  id="blog-seo-description"
                  name="blogSeoDescription"
                  label="SEO description"
                  optional
                  multiline
                  defaultValue={product.blog.seoDescription}
                  hint={SEO_DESCRIPTION_HINT}
                  max={SEO_DESCRIPTION_MAX}
                />
              </div>
              <Button type="submit" disabled={savingTab === "blog" || isNew}>
                Save blog
              </Button>
            </form>
          </TabsContent>

          <TabsContent value="versions" className="space-y-4">
            <p className="text-body-sm text-fg-muted">
              Adding a version sets `current_version` and notifies owners per update policy.
            </p>
            <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="ver-version" label="Version (semver)" required>
                  <Input
                    id="ver-version"
                    data-testid="version-input"
                    placeholder="1.2.0"
                    className="font-mono"
                    value={newVersion}
                    onChange={(e) => setNewVersion(e.target.value)}
                  />
                </Field>
                <Field id="ver-summary" label="Changelog summary" optional>
                  <Input
                    id="ver-summary"
                    data-testid="version-summary"
                    value={versionSummary}
                    onChange={(e) => setVersionSummary(e.target.value)}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="ver-added" label="Added (one per line)" optional>
                  <Textarea
                    id="ver-added"
                    data-testid="version-added"
                    rows={3}
                    value={versionAdded}
                    onChange={(e) => setVersionAdded(e.target.value)}
                  />
                </Field>
                <Field id="ver-changed" label="Changed (one per line)" optional>
                  <Textarea
                    id="ver-changed"
                    rows={3}
                    value={versionChanged}
                    onChange={(e) => setVersionChanged(e.target.value)}
                  />
                </Field>
                <Field id="ver-fixed" label="Fixed (one per line)" optional>
                  <Textarea
                    id="ver-fixed"
                    rows={3}
                    value={versionFixed}
                    onChange={(e) => setVersionFixed(e.target.value)}
                  />
                </Field>
                <Field id="ver-breaking" label="Breaking (one per line)" optional>
                  <Textarea
                    id="ver-breaking"
                    rows={3}
                    value={versionBreaking}
                    onChange={(e) => setVersionBreaking(e.target.value)}
                  />
                </Field>
              </div>
              <div className="space-y-2">
                <Label>Release file</Label>
                <div className="flex items-center gap-3">
                  {versionReleaseFile.name ? (
                    <span className="text-body-sm text-fg-muted">{versionReleaseFile.name}</span>
                  ) : null}
                  <input
                    ref={versionReleaseFileInputRef}
                    type="file"
                    className="hidden"
                    onChange={handleVersionReleaseFileChosen}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={versionReleaseFileUploading}
                    onClick={() => versionReleaseFileInputRef.current?.click()}
                  >
                    <UploadIcon aria-hidden />
                    {versionReleaseFileUploading ? "Uploading…" : "Upload release file"}
                  </Button>
                </div>
              </div>
              <Button
                size="sm"
                data-testid="add-version-submit"
                disabled={savingVersion || isNew || newVersion.trim().length === 0}
                onClick={saveVersion}
              >
                <PlusIcon aria-hidden /> Add version
              </Button>
            </div>
            <div className="rounded-lg border border-border bg-surface">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Version</TableHead>
                    <TableHead>Released</TableHead>
                    <TableHead>Changelog</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {versions.map((v) => (
                    <TableRow key={v.version}>
                      <TableCell className="font-mono">{v.version}</TableCell>
                      <TableCell>{formatDate(v.releasedAt)}</TableCell>
                      <TableCell className="whitespace-normal text-fg-muted">
                        {v.changelog}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </TabsContent>

          <TabsContent value="testimonials" className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-body-sm text-fg-muted">Curated by admins. Drag to reorder.</p>
              <Button size="sm" onClick={addTestimonial}>
                <PlusIcon aria-hidden /> Add testimonial
              </Button>
            </div>
            <ul className="space-y-3">
              {testimonials.map((t, i) => (
                <li key={t.id} className="space-y-2 rounded-md border border-border bg-surface p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <Field id={`tm-author-${t.id}`} label="Author" required>
                      <Input
                        id={`tm-author-${t.id}`}
                        value={t.author}
                        onChange={(e) => updateTestimonial(t.id, { author: e.target.value })}
                      />
                    </Field>
                    <Field id={`tm-title-${t.id}`} label="Title" optional>
                      <Input
                        id={`tm-title-${t.id}`}
                        value={t.title ?? ""}
                        onChange={(e) => updateTestimonial(t.id, { title: e.target.value })}
                      />
                    </Field>
                    <Field id={`tm-company-${t.id}`} label="Company" optional>
                      <Input
                        id={`tm-company-${t.id}`}
                        value={t.company ?? ""}
                        onChange={(e) => updateTestimonial(t.id, { company: e.target.value })}
                      />
                    </Field>
                  </div>
                  <Field id={`tm-quote-${t.id}`} label="Quote" required>
                    <Textarea
                      id={`tm-quote-${t.id}`}
                      value={t.quote}
                      onChange={(e) => updateTestimonial(t.id, { quote: e.target.value })}
                      rows={2}
                    />
                  </Field>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2">
                      <Switch
                        id={`tm-pub-${t.id}`}
                        checked={t.published}
                        onCheckedChange={(v) => updateTestimonial(t.id, { published: v })}
                        aria-label={`Published: ${t.author || "new testimonial"}`}
                      />
                      <Label htmlFor={`tm-pub-${t.id}`}>Published</Label>
                    </div>
                    <RowActions
                      label={`Actions for testimonial ${t.author || i + 1}`}
                      actions={[
                        { label: "Save", onSelect: () => saveTestimonialAt(i) },
                        {
                          label: "Delete",
                          destructive: true,
                          separatorBefore: true,
                          onSelect: () => deleteTestimonialAt(i),
                        },
                      ]}
                    />
                  </div>
                </li>
              ))}
              {testimonials.length === 0 ? (
                <li className="text-body-sm text-fg-muted">No testimonials yet.</li>
              ) : null}
            </ul>
          </TabsContent>

          <TabsContent value="faqs" className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-body-sm text-fg-muted">
                Product FAQs feed the assistant&rsquo;s knowledge index.
              </p>
              <Button size="sm" onClick={addFaq}>
                <PlusIcon aria-hidden /> Add FAQ
              </Button>
            </div>
            <ul className="space-y-3">
              {faqs.map((f, i) => (
                <li key={f.id} className="space-y-2 rounded-md border border-border bg-surface p-3">
                  <Field id={`faq-q-${f.id}`} label={`Question ${i + 1}`} required>
                    <Input
                      id={`faq-q-${f.id}`}
                      value={f.question}
                      onChange={(e) => updateFaq(f.id, { question: e.target.value })}
                    />
                  </Field>
                  <Field id={`faq-a-${f.id}`} label="Answer" required>
                    <Textarea
                      id={`faq-a-${f.id}`}
                      value={f.answer}
                      onChange={(e) => updateFaq(f.id, { answer: e.target.value })}
                      rows={2}
                    />
                  </Field>
                  <div className="flex items-center gap-2">
                    <RowActions
                      label={`Actions for FAQ ${f.question || i + 1}`}
                      actions={[
                        { label: "Save", onSelect: () => saveFaqAt(i) },
                        { label: "Move up", disabled: i === 0, onSelect: () => moveFaq(i, -1) },
                        {
                          label: "Move down",
                          disabled: i === faqs.length - 1,
                          onSelect: () => moveFaq(i, 1),
                        },
                        {
                          label: "Delete",
                          destructive: true,
                          separatorBefore: true,
                          onSelect: () => deleteFaqAt(i),
                        },
                      ]}
                    />
                  </div>
                </li>
              ))}
              {faqs.length === 0 ? (
                <li className="text-body-sm text-fg-muted">No FAQs yet.</li>
              ) : null}
            </ul>
          </TabsContent>

          <TabsContent value="publish" className="space-y-5">
            <div className="rounded-lg border border-border bg-surface p-4">
              <h2 className="mb-3 text-h4">Readiness checklist</h2>
              <ul className="space-y-2 text-body-sm">
                {[
                  ["Offering with base price and payment method", complete.offerings],
                  ["At least one media file (image, video or PDF)", complete.media],
                  ["Ownership active or pending", complete.ownership],
                  ["SEO title (optional)", complete.seo],
                ].map(([label, ok]) => (
                  <li key={String(label)} className="flex items-center gap-2">
                    {ok ? (
                      <CheckIcon aria-hidden className="size-4 text-success" />
                    ) : (
                      <CircleIcon aria-hidden className="size-3 text-fg-subtle" />
                    )}
                    <span className="sr-only">{ok ? "Done:" : "Missing:"}</span>
                    {label}
                  </li>
                ))}
              </ul>
            </div>
            {flags.has("is_unlisted") ? (
              <Banner tone="neutral">
                Unlisted products are excluded from listings, search and sitemap.
              </Banner>
            ) : null}
            {flags.has("is_coming_soon") ? (
              <Banner tone="warning">Coming soon hides the Buy button.</Banner>
            ) : null}
            {flags.has("tax_enabled") && !gstinConfigured ? (
              <Banner tone="warning">
                Tax applies only once a GSTIN is configured in Settings.
              </Banner>
            ) : null}
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const publishAt = String(new FormData(e.currentTarget).get("publishAt") ?? "");
                void submitForApproval(publishAt);
              }}
            >
              <Field
                id="pub-at"
                label="Publish at"
                optional
                hint="Leave empty to publish on approval."
              >
                <Input id="pub-at" name="publishAt" type="datetime-local" />
              </Field>
              <ApprovalGateNotice approvers={approvers} what="Publishing" />
              <div className="flex gap-2">
                <Button
                  type="submit"
                  disabled={
                    product.status === "pending_approval" ||
                    product.status === "archived" ||
                    missingReadiness.length > 0
                  }
                >
                  {product.status === "published"
                    ? "Republish (needs approval)"
                    : "Submit for approval"}
                </Button>
                {missingReadiness.length > 0 ? (
                  <p
                    className="self-center text-caption text-fg-muted"
                    data-testid="publish-blocked"
                  >
                    Complete before submitting: {missingReadiness.join("; ")}.
                  </p>
                ) : null}
                {product.status === "published" ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setLifecycleReason("");
                      setLifecycleDialog("unpublish");
                    }}
                  >
                    Unpublish
                  </Button>
                ) : null}
              </div>
            </form>
            {product.approval ? (
              <div className="rounded-lg border border-border bg-surface p-4">
                <h2 className="mb-2 text-h4">Approval history</h2>
                <p className="flex items-center gap-2 text-body-sm">
                  <StatusBadge
                    kind="approval_requests.status"
                    value={product.approval.status}
                    size="sm"
                  />{" "}
                  {formatDateTime(product.approval.at)}
                </p>
              </div>
            ) : null}
          </TabsContent>
        </div>
      </Tabs>

      <Dialog open={lifecycleDialog !== null} onOpenChange={(o) => !o && setLifecycleDialog(null)}>
        <DialogContent>
          {lifecycleDialog ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {lifecycleDialog === "unpublish"
                    ? `Unpublish ${product.name}?`
                    : lifecycleDialog === "archive"
                      ? `Archive ${product.name}?`
                      : `Delete ${product.name}?`}
                </DialogTitle>
                <DialogDescription>
                  {lifecycleDialog === "unpublish"
                    ? "The product page stops serving immediately. Existing customers keep access."
                    : lifecycleDialog === "archive"
                      ? "Existing customers keep access. Another admin must approve."
                      : "Another admin must approve. Blocked while any orders exist."}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="pe-lifecycle-reason" required>
                  Reason
                </Label>
                <Textarea
                  id="pe-lifecycle-reason"
                  required
                  aria-required
                  value={lifecycleReason}
                  onChange={(e) => setLifecycleReason(e.target.value)}
                />
              </div>
              {lifecycleDialog !== "unpublish" ? (
                <ApprovalGateNotice
                  approvers={approvers}
                  what={lifecycleDialog === "archive" ? "Archiving" : "Deleting"}
                />
              ) : null}
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="ghost">Cancel</Button>
                </DialogClose>
                <Button
                  variant={lifecycleDialog === "delete" ? "destructive" : "primary"}
                  disabled={lifecycleBusy}
                  onClick={confirmLifecycle}
                >
                  {lifecycleDialog === "unpublish" ? "Unpublish" : "Request approval"}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Repeatable short-line list with keyboard reorder buttons — controlled by the parent. */
function ListEditor({
  id,
  label,
  items,
  onChange,
}: {
  id: string;
  label: string;
  items: string[];
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = React.useState("");
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`${id}-new`}>{label}</Label>
      <ul className="space-y-1">
        {items.map((item, i) => (
          <li key={`${id}-${i}`} className="flex items-center gap-1">
            <Input
              aria-label={`${label} ${i + 1}`}
              value={item}
              onChange={(e) => onChange(items.map((v, j) => (j === i ? e.target.value : v)))}
              className="h-8"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${label} ${i + 1}`}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
            >
              ×
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex gap-1">
        <Input
          id={`${id}-new`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`Add ${label.toLowerCase()}`}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const v = draft.trim();
              if (v) {
                onChange([...items, v]);
                setDraft("");
              }
            }
          }}
        />
      </div>
    </div>
  );
}

/** "Propose new split" form (ownership tab) — its own component so the effective-date input
 *  stays local state without adding another field to the parent's already-large state set. */
function ProposeSplitForm({
  split,
  onChange,
  partners,
  approvers,
  onCancel,
  onSubmit,
}: {
  split: SplitValue;
  onChange: (next: SplitValue) => void;
  partners: Array<{ id: string; name: string }>;
  approvers: string[];
  onCancel: () => void;
  onSubmit: (effectiveFrom: string) => void | Promise<void>;
}) {
  const [effectiveFrom, setEffectiveFrom] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  // Company cut + all partner shares must sum to 100 % (10 000 bps), same rule as SplitEditor.
  const total = split.companyCutBps + split.lines.reduce((s, l) => s + l.bps, 0);

  return (
    <form
      className="space-y-4 rounded-lg border border-accent bg-surface p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setSubmitting(true);
        await onSubmit(effectiveFrom);
        setSubmitting(false);
      }}
    >
      <h2 className="text-h4">Propose new split</h2>
      <SplitEditor idPrefix="own" value={split} onChange={onChange} partners={partners} />
      <Field
        id="own-effective"
        label="Effective date"
        optional
        hint="Leave empty for as soon as approved."
      >
        <Input
          id="own-effective"
          type="date"
          value={effectiveFrom}
          onChange={(e) => setEffectiveFrom(e.target.value)}
        />
      </Field>
      <ApprovalGateNotice approvers={approvers} what="Changing ownership" />
      <div className="flex gap-2">
        <Button
          type="submit"
          disabled={
            !(total === 10000 || (split.lines.length === 0 && split.companyCutBps === 10000)) ||
            submitting
          }
        >
          Request approval
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * R8-03 — plain-language "what the customer gets after payment is confirmed" for one offering,
 * with the exact place each piece is configured, so delivery is never a mystery to the owner.
 */
function DeliveryHowItWorks({
  deliveryType,
  provisioning,
  hasReleaseFile,
  onOpenVersions,
}: {
  deliveryType: string;
  provisioning: "manual" | "automated";
  hasReleaseFile: boolean;
  onOpenVersions: () => void;
}) {
  const versionsLink = (
    <button type="button" className="text-accent-text underline" onClick={onOpenVersions}>
      Versions tab
    </button>
  );
  let body: React.ReactNode = null;
  if (deliveryType === "download") {
    body = (
      <>
        After payment is confirmed the customer gets a <strong>Download</strong> button on Account →
        Purchases for the latest release file. Upload release files from the {versionsLink} (add a
        version and attach the file).
        {hasReleaseFile ? null : (
          <strong> No release file is uploaded yet — buyers would have nothing to download.</strong>
        )}
      </>
    );
  } else if (deliveryType === "license") {
    body =
      provisioning === "automated" ? (
        <>
          <strong>Automated:</strong> a unique licence key (CK-XXXX-…) is generated the moment
          payment is confirmed. The customer reveals and copies it on Account → Purchases.
        </>
      ) : (
        <>
          <strong>Manual:</strong> after payment an open task appears in{" "}
          <a href="/admin/entitlements" className="text-accent-text underline">
            Entitlements
          </a>
          ; use the row menu → &ldquo;Enter licence key&rdquo;. The customer then reveals it on
          Account → Purchases. Switch Provisioning to Automated to issue keys instantly.
        </>
      );
  } else if (deliveryType === "saas" || deliveryType === "hosted" || deliveryType === "service") {
    body = (
      <>
        After payment a provisioning task opens in{" "}
        <a href="/admin/entitlements" className="text-accent-text underline">
          Entitlements
        </a>{" "}
        → Delivery tasks. Mark it done once access is set up; the customer sees status and
        instructions on Account → Purchases.
      </>
    );
  }
  if (!body) return null;
  return (
    <div
      className="mb-4 rounded-md border border-border bg-surface p-3 text-body-sm text-fg-muted"
      data-testid="delivery-how-it-works"
    >
      <p className="mb-1 font-semibold text-fg">How delivery works for this offering</p>
      <p>{body}</p>
    </div>
  );
}
