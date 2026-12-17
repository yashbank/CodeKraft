/**
 * Product editor: industry, tech stack and requirements save and reload; the ownership tab lets
 * every saved partner be picked once, and explains itself when there are none.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/modules/catalog/admin-mutations", () => {
  const ok = () => vi.fn(async () => ({ ok: true, data: {} }));
  return {
    createProduct: ok(),
    createProductVersion: ok(),
    proposeOwnershipSplit: ok(),
    removeOffering: ok(),
    removeProductFaq: ok(),
    removeProductTestimonial: ok(),
    publishProductBlogById: ok(),
    reorderProductFaqsList: ok(),
    requestProductArchive: ok(),
    requestProductDelete: ok(),
    saveOffering: ok(),
    saveProductBlog: ok(),
    saveProductFaq: ok(),
    saveProductTestimonial: ok(),
    unpublishProductBlogById: ok(),
    setOfferingPaymentMethods: ok(),
    setOfferingPrices: ok(),
    submitProductForApproval: ok(),
    unpublishProduct: ok(),
    updateProduct: vi.fn(async () => ({
      ok: true,
      data: { product: { updatedAt: new Date().toISOString() } },
    })),
  };
});
vi.mock("@/modules/media/admin-mutations", () => ({
  attachProductMedia: vi.fn(),
  detachProductMedia: vi.fn(),
  reorderProductMedia: vi.fn(),
}));

import { ProductEditor } from "@/components/admin/catalog/ProductEditor";
import type { ProductEditorData } from "@/components/admin/types";
import { CATEGORIES, PRODUCT_EDITOR } from "@/app/dev/screens/_fixtures/admin";
import { proposeOwnershipSplit, updateProduct } from "@/modules/catalog/admin-mutations";
import { addChips } from "@/components/admin/catalog/ChipInput";

function renderEditor(patch: Partial<ProductEditorData>) {
  return render(
    <ProductEditor
      product={{ ...PRODUCT_EDITOR, ...patch }}
      categories={CATEGORIES}
      approvers={["Priya Nair"]}
      listHref="/admin/products"
      approvalsHref="/admin/approvals"
      currencies={["INR"]}
      gstinConfigured={true}
    />,
  );
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("content tab", () => {
  it("saves industry, tech stack and requirements, keeping text typed without Enter", async () => {
    const user = userEvent.setup();
    renderEditor({ industry: [], techStack: [], requirements: "" });
    await user.click(screen.getByRole("tab", { name: /Content/ }));

    await user.type(screen.getByLabelText(/^Industry/), "Manufacturing{Enter}Retail");
    await user.type(screen.getByLabelText(/^Tech stack/), "Next.js, React");
    await user.type(screen.getByLabelText(/^Requirements/), "A browser{Enter}A phone");
    await user.click(screen.getByRole("button", { name: "Save content" }));

    expect(updateProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        patch: expect.objectContaining({
          industry: ["Manufacturing", "Retail"],
          techStack: ["Next.js", "React"],
          requirementsJson: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "A browser\nA phone" }] },
            ],
          },
        }),
      }),
    );
  });

  it("clears requirements with null", async () => {
    const user = userEvent.setup();
    renderEditor({ requirements: "Old text" });
    await user.click(screen.getByRole("tab", { name: /Content/ }));
    await user.clear(screen.getByLabelText(/^Requirements/));
    await user.click(screen.getByRole("button", { name: "Save content" }));
    expect(updateProduct).toHaveBeenCalledWith(
      expect.objectContaining({ patch: expect.objectContaining({ requirementsJson: null }) }),
    );
  });

  it("skips blanks and duplicates", () => {
    expect(addChips(["React"], " react, , Node \nGo")).toEqual(["React", "Node", "Go"]);
  });
});

describe("ownership tab", () => {
  const ownership: ProductEditorData["ownership"] = [
    {
      version: 1,
      companyCutBps: 10000,
      lines: [],
      effectiveFrom: "2026-12-16T00:00:00.000Z",
      status: "active",
    },
  ];

  it("proposes a split between two different partners", async () => {
    const user = userEvent.setup();
    renderEditor({
      ownership,
      partners: [
        { id: "p1", name: "Asha" },
        { id: "p2", name: "Ravi" },
      ],
    });
    await user.click(screen.getByRole("tab", { name: /Ownership/ }));
    await user.click(screen.getByRole("button", { name: "Propose new split" }));
    const add = screen.getByRole("button", { name: /Add partner/ });
    await user.click(add);
    await user.click(add);
    expect(add).toBeDisabled();

    const [company, first, second] = screen.getAllByLabelText("%");
    fireEvent.change(company!, { target: { value: "20" } });
    fireEvent.change(first!, { target: { value: "40" } });
    fireEvent.change(second!, { target: { value: "40" } });
    await user.click(screen.getByRole("button", { name: "Request approval" }));

    expect(proposeOwnershipSplit).toHaveBeenCalledWith(
      expect.objectContaining({
        companyCutBps: 2000,
        lines: [
          { partnerId: "p1", shareBps: 4000 },
          { partnerId: "p2", shareBps: 4000 },
        ],
      }),
    );
  });

  it("points to Finance → Partners when there are none", async () => {
    const user = userEvent.setup();
    renderEditor({ ownership, partners: [] });
    await user.click(screen.getByRole("tab", { name: /Ownership/ }));
    expect(screen.getByText("No partners to share with yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Finance → Partners/ })).toHaveAttribute(
      "href",
      "/admin/finance/partners",
    );
  });
});
