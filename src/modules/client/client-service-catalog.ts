// ERP-CL-01: stable identifiers; keep IDs unchanged when editing labels.
export const CLIENT_SERVICE_CATALOG = [
  {
    "name": "Performance & Intelligence",
    "groups": [
      {
        "name": "Digital Growth Strategy",
        "services": [
          {
            "id": "digital-advertising",
            "name": "Digital Advertising (beberapa platform)"
          }
        ]
      },
      {
        "name": "Search Authority",
        "services": [
          {
            "id": "seo-on-page",
            "name": "SEO On-page"
          },
          {
            "id": "seo-technical",
            "name": "SEO Technical"
          },
          {
            "id": "seo-off-page",
            "name": "SEO Off-page"
          }
        ]
      },
      {
        "name": "Market Intelligence",
        "services": [
          {
            "id": "data-analytics",
            "name": "Data Analytics"
          },
          {
            "id": "media-monitoring",
            "name": "Media Monitoring"
          },
          {
            "id": "consumer-behavior-research",
            "name": "Consumer Behavior Research"
          }
        ]
      },
      {
        "name": "Influencer & Partnership",
        "services": [
          {
            "id": "influencer-strategy",
            "name": "Influencer Strategy"
          },
          {
            "id": "kol-strategy",
            "name": "KOL Strategy"
          },
          {
            "id": "media-partner-strategy",
            "name": "Media Partner Strategy"
          }
        ]
      }
    ]
  },
  {
    "name": "Creative Production",
    "groups": [
      {
        "name": "Content Production",
        "services": [
          {
            "id": "high-end-product-photography",
            "name": "High-end Product Photography"
          },
          {
            "id": "high-end-product-videography",
            "name": "High-end Product Videography"
          }
        ]
      },
      {
        "name": "Social Media Management",
        "services": [
          {
            "id": "end-to-end-content-strategy-execution",
            "name": "End-to-end Content Strategy & Execution"
          }
        ]
      }
    ]
  },
  {
    "name": "Digital Infrastructure",
    "groups": [
      {
        "name": "Strategic Web Development",
        "services": [
          {
            "id": "custom-fullstack-development",
            "name": "Custom Fullstack Development"
          },
          {
            "id": "web-redesign",
            "name": "Web Redesign"
          },
          {
            "id": "landing-page-optimization",
            "name": "Landing Page Optimization"
          }
        ]
      },
      {
        "name": "Software Solutions",
        "services": [
          {
            "id": "custom-erp-systems",
            "name": "Custom ERP Systems"
          },
          {
            "id": "process-automation",
            "name": "Process Automation"
          }
        ]
      },
      {
        "name": "UI/UX Engineering",
        "services": [
          {
            "id": "user-centric-design-prototyping",
            "name": "User-centric Design & Prototyping"
          }
        ]
      }
    ]
  }
] as const;

export const CLIENT_SERVICE_IDS: readonly string[] = CLIENT_SERVICE_CATALOG.flatMap(
  (pillar) => pillar.groups.flatMap((group) => group.services.map((service) => service.id)),
);

export function validateClientServiceIds(value: unknown):
  { ok: true; ids: string[] } | { ok: false; message: string } {
  if (!Array.isArray(value) || value.length > CLIENT_SERVICE_IDS.length) {
    return { ok: false, message: "Pilihan layanan harus berupa array dengan maksimal 19 ID." };
  }
  const selected = new Set<string>();
  for (const id of value) {
    if (typeof id !== "string" || !CLIENT_SERVICE_IDS.includes(id)) {
      return { ok: false, message: "ID sub-service tidak dikenal." };
    }
    if (selected.has(id)) return { ok: false, message: "ID sub-service duplikat." };
    selected.add(id);
  }
  return { ok: true, ids: CLIENT_SERVICE_IDS.filter((id) => selected.has(id)) };
}

export function sameClientServiceIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((id, i) => id === right[i]);
}
