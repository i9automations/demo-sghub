import { describe, it, expect } from "vitest";
import { isMobileBlocked, blockedScreenLabel, MOBILE_BLOCKED_PREFIXES } from "./mobile-blocked-routes";

describe("mobile-blocked-routes", () => {
  describe("isMobileBlocked", () => {
    it("blocks /supply and its sub-paths", () => {
      expect(isMobileBlocked("/supply")).toBe(true);
      expect(isMobileBlocked("/supply/")).toBe(true);
      expect(isMobileBlocked("/supply/something")).toBe(true);
    });

    it("blocks /financeiro and its sub-paths", () => {
      expect(isMobileBlocked("/financeiro")).toBe(true);
      expect(isMobileBlocked("/financeiro/cancelamentos")).toBe(true);
      expect(isMobileBlocked("/financeiro/nfes-recebidas")).toBe(true);
    });

    it("does NOT block /, /canais, /login", () => {
      expect(isMobileBlocked("/")).toBe(false);
      expect(isMobileBlocked("/canais")).toBe(false);
      expect(isMobileBlocked("/login")).toBe(false);
    });

    it("does NOT match a prefix that shares the first segment", () => {
      // /supplier-portal should NOT be blocked just because it starts with "/supp"
      expect(isMobileBlocked("/supplier-portal")).toBe(false);
      // /financeiroteste should NOT be blocked just because it starts with "/financeiro"
      expect(isMobileBlocked("/financeirotesting")).toBe(false);
    });

    it("exports the prefix list for documentation/debug", () => {
      expect(MOBILE_BLOCKED_PREFIXES).toEqual(["/supply", "/financeiro"]);
    });
  });

  describe("blockedScreenLabel", () => {
    it("maps known supply subviews to PT-BR labels", () => {
      expect(blockedScreenLabel("/supply")).toBe("Estoque Unificado");
      expect(blockedScreenLabel("/supply?view=demand")).toBe("Planejamento de Demanda");
      expect(blockedScreenLabel("/supply?view=pedidos")).toBe("Recomendacao de Pedidos");
      expect(blockedScreenLabel("/supply?view=vinculo")).toBe("Vinculo de SKUs");
      expect(blockedScreenLabel("/supply?view=cotacoes")).toBe("Cotacoes");
      expect(blockedScreenLabel("/supply?view=invoice")).toBe("Notas Fiscais");
    });

    it("maps known financeiro sub-paths", () => {
      expect(blockedScreenLabel("/financeiro/cancelamentos")).toBe("Cancelamentos Fiscais");
      expect(blockedScreenLabel("/financeiro/nfes-recebidas")).toBe("NF-es Recebidas");
    });

    it("falls back to a generic label for unknown blocked paths", () => {
      expect(blockedScreenLabel("/financeiro/algo-novo")).toBe("Esta secao");
      expect(blockedScreenLabel("/supply?view=brand-new")).toBe("Esta secao");
    });

    it("strips URL fragments when parsing the view query", () => {
      expect(blockedScreenLabel("/supply?view=demand#top")).toBe("Planejamento de Demanda");
    });
  });
});
