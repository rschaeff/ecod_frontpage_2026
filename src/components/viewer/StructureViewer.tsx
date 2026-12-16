'use client';

import { useRef, useEffect, useState, useSyncExternalStore } from 'react';
import { useTheme } from '@/components/providers/ThemeProvider';
import { basePath } from '@/lib/config';
import { isViewerBaseApplied, VIEWER_READY_EVENT } from '@/lib/viewer-sync';

interface DomainInfo {
  range: string;
  id?: string;
  colorIndex?: number;  // For PDB view: explicit color index
}

interface StructureViewerProps {
  uid?: number;           // Domain UID - for loading pre-cut domain PDB
  pdbId?: string | null;
  afId?: string | null;   // AlphaFold UniProt ID
  customUrl?: string;     // Arbitrary URL to a PDB/CIF file (e.g., EPP structures)
  customFormat?: string;  // Format for customUrl: 'pdb', 'mmcif', 'cif' (default: 'mmcif')
  chainId?: string | null;
  range?: string | null;
  domainId?: string;
  ligandResidues?: string | null;  // e.g., "B:401,B:402,B:404"
  siteResidues?: string | null;    // e.g., "A:57:reactant,A:102:interaction" (role colours)
  domains?: DomainInfo[];  // For protein/PDB view: array of domains with ranges
  nucleicAcidChains?: string[];  // Chain IDs that are RNA/DNA
  showLigands?: boolean;   // Show all ligands/cofactors (default: false)
  showNucleicAcids?: boolean;  // Show RNA/DNA (default: false)
  className?: string;
}

const noopSubscribe = () => () => {};

export default function StructureViewer({
  uid,
  pdbId,
  afId,
  customUrl,
  customFormat,
  chainId,
  range,
  domainId,
  ligandResidues,
  siteResidues,
  domains,
  nucleicAcidChains,
  showLigands = false,
  showNucleicAcids = false,
  className = '',
}: StructureViewerProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  // Per-mount cache-busting timestamp. It is only used once hydrated (the server
  // snapshot below is false), so a server/client difference never reaches the HTML.
  const [mountTime] = useState(() => Date.now());
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  // Load outcome for a specific URL. Loading/error are derived from it, so a new
  // URL is "loading" automatically without resetting state in an effect.
  const [loadState, setLoadState] = useState<{ url: string; error: boolean } | null>(null);
  const { resolvedTheme } = useTheme();

  // Build viewer URL with parameters (null until hydrated)
  const viewerUrl = hydrated ? buildViewerUrl({ uid, pdbId, afId, customUrl, customFormat, chainId, range, domainId, ligandResidues, siteResidues, domains, nucleicAcidChains, showLigands, showNucleicAcids }, mountTime, resolvedTheme) : null;
  const isLoading = loadState?.url !== viewerUrl;
  const hasError = !isLoading && loadState?.error === true;

  function buildViewerUrl(
    props: StructureViewerProps,
    timestamp: number,
    theme: 'light' | 'dark'
  ): string | null {
    const { uid, pdbId, afId, customUrl, customFormat, chainId, range, domainId, ligandResidues, siteResidues, domains, nucleicAcidChains, showLigands, showNucleicAcids } = props;
    // Need either UID (for domain PDB), pdbId/afId (for full structure), or customUrl
    if (uid == null && !pdbId && !afId && !customUrl) return null;

    const params = new URLSearchParams();
    params.set('theme', theme);

    if (uid != null) {
      params.set('uid', uid.toString());
    }
    if (pdbId) {
      params.set('pdb', pdbId);
    }
    if (afId) {
      params.set('af', afId);
    }
    if (customUrl) {
      params.set('customUrl', customUrl);
      if (customFormat) {
        params.set('customFormat', customFormat);
      }
    }
    if (chainId) {
      params.set('chain', chainId);
    }
    if (range) {
      params.set('range', range);
    }
    if (domainId) {
      params.set('domain', domainId);
    }
    if (ligandResidues) {
      params.set('ligands', ligandResidues);
    }
    if (siteResidues) {
      params.set('sites', siteResidues);
    }
    if (domains && domains.length > 0) {
      // Pass domains as JSON for protein/PDB view multi-coloring
      params.set('domains', JSON.stringify(domains));
    }
    if (nucleicAcidChains && nucleicAcidChains.length > 0) {
      params.set('naChains', nucleicAcidChains.join(','));
    }
    if (showLigands) {
      params.set('showLigands', 'true');
    }
    if (showNucleicAcids) {
      params.set('showNucleicAcids', 'true');
    }

    // Pass basePath so viewer can construct correct API URLs
    if (basePath) {
      params.set('basePath', basePath);
    }

    // Add cache-busting timestamp to prevent stale iframe content
    params.set('_t', timestamp.toString());
    return `${basePath}/viewer/index.html?${params.toString()}`;
  }

  // Handle iframe load events and cleanup
  useEffect(() => {
    if (!viewerUrl) return;  // Skip if URL not ready yet

    const iframe = iframeRef.current;
    if (!iframe) return;

    const handleLoad = () => {
      setLoadState({ url: viewerUrl, error: false });
    };

    const handleError = () => {
      setLoadState({ url: viewerUrl, error: true });
    };

    iframe.addEventListener('load', handleLoad);
    iframe.addEventListener('error', handleError);

    return () => {
      iframe.removeEventListener('load', handleLoad);
      iframe.removeEventListener('error', handleError);

      // Signal viewer to cleanup on unmount
      if (iframe.contentWindow) {
        iframe.contentWindow.postMessage(
          { target: 'ecod-viewer', action: 'destroy' },
          '*'
        );
      }
    };
  }, [viewerUrl]);  // Re-run when URL changes

  // Relay commands from other components on the page (e.g. the functional
  // annotation track: 'sites', 'focusResidue') into the Mol* iframe. A window
  // event keeps those components independent of where the viewer is mounted.
  useEffect(() => {
    const relay = (e: Event) => {
      const detail = (e as CustomEvent<{ action: string; value: unknown }>).detail;
      if (!detail || typeof detail.action !== 'string') return;
      iframeRef.current?.contentWindow?.postMessage(
        { target: 'ecod-viewer', action: detail.action, value: detail.value },
        '*'
      );
    };
    window.addEventListener('ecod-viewer-command', relay);
    return () => window.removeEventListener('ecod-viewer-command', relay);
  }, []);

  // The other direction: the iframe says it has (re)applied its own colouring,
  // which wipes any sites laid over it (after load, a theme change or a view
  // switch). Re-announced on the page so the component showing sites resends them.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== iframeRef.current?.contentWindow || !isViewerBaseApplied(e.data)) return;
      window.dispatchEvent(new CustomEvent(VIEWER_READY_EVENT));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Send commands to the viewer
  const sendCommand = (action: string) => {
    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        { target: 'ecod-viewer', action },
        '*'
      );
    }
  };

  // Show loading during SSR/hydration
  if (!hydrated) {
    return (
      <div className={`bg-gray-100 rounded flex items-center justify-center ${className}`}>
        <div className="text-center">
          <div className="w-8 h-8 border-3 border-gray-200 border-t-blue-500 rounded-full animate-spin mx-auto mb-2"></div>
          <p className="text-gray-500 text-sm">Loading viewer...</p>
        </div>
      </div>
    );
  }

  if (!viewerUrl) {
    return (
      <div className={`bg-gray-100 rounded flex items-center justify-center ${className}`}>
        <p className="text-gray-400">No structure available</p>
      </div>
    );
  }

  if (hasError) {
    return (
      <div className={`bg-gray-100 rounded flex items-center justify-center ${className}`}>
        <div className="text-center">
          <p className="text-gray-500 mb-2">Failed to load structure viewer</p>
          <button
            onClick={() => {
              setLoadState(null);
            }}
            className="text-sm text-blue-600 hover:underline"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      {/* Loading overlay */}
      {isLoading && (
        <div className="absolute inset-0 bg-gray-100 rounded flex items-center justify-center z-10">
          <div className="text-center">
            <div className="w-8 h-8 border-3 border-gray-200 border-t-blue-500 rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-gray-500 text-sm">Loading viewer...</p>
          </div>
        </div>
      )}

      {/* Viewer iframe - key forces recreation on URL change */}
      <iframe
        key={viewerUrl}
        ref={iframeRef}
        src={viewerUrl}
        className="w-full h-full rounded border-0"
        title="3D Structure Viewer"
        allow="fullscreen"
        sandbox="allow-scripts allow-same-origin"
      />

      {/* External controls (optional, viewer has its own) */}
      <div className="absolute top-2 right-2 z-10 flex gap-1">
        <button
          onClick={() => sendCommand('reset')}
          className="p-1.5 bg-white/90 hover:bg-white rounded border border-gray-200 text-gray-600 hover:text-gray-900 transition-colors"
          title="Reset view"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        </button>
        {pdbId && (
          <a
            href={`https://www.rcsb.org/3d-view/${pdbId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1.5 bg-white/90 hover:bg-white rounded border border-gray-200 text-gray-600 hover:text-gray-900 transition-colors"
            title="Open in RCSB PDB"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
          </a>
        )}
      </div>
    </div>
  );
}
