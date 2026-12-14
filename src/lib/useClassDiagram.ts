import { useEffect, useRef, useState } from 'react';
import { convertCodeToUml } from './codeToUml';
import { renderKrokiDiagram } from './kroki';
import type { LLDProblem } from './lldData';

export function useClassDiagram(oopCode: string, codeLanguage: 'java' | 'cpp' | 'python', activeProblem: LLDProblem | null) {
  const [compiledSuccessfully, setCompiledSuccessfully] = useState(false);
  const [diagramSvg, setDiagramSvg] = useState<string | null>(null);
  const [isGeneratingDiagram, setIsGeneratingDiagram] = useState(false);
  const [diagramError, setDiagramError] = useState<string | null>(null);
  // Edits invalidate pending compilations. A retry also supersedes an earlier render.
  const revision = useRef(0);
  const diagramRequest = useRef(0);
  useEffect(() => {
    revision.current++;
    diagramRequest.current++;
    setDiagramSvg(null);
    setDiagramError(null);
    setIsGeneratingDiagram(false);
    setCompiledSuccessfully(false);
  }, [oopCode, codeLanguage, activeProblem]);

  const handleGenerateDiagram = async () => {
    if (!activeProblem) return;
    const request = ++diagramRequest.current;
    setIsGeneratingDiagram(true);
    setDiagramError(null);
    try {
      const markup = convertCodeToUml(oopCode, codeLanguage, activeProblem.title);
      const res = await renderKrokiDiagram(markup, 'plantuml');
      if (!res.svg) throw new Error('Empty diagram');
      if (request === diagramRequest.current) setDiagramSvg(res.svg);
    } catch {
      if (request === diagramRequest.current) setDiagramError('Could not render the class diagram. Check your declarations and retry.');
    } finally {
      if (request === diagramRequest.current) setIsGeneratingDiagram(false);
    }
  };

  return { revision, compiledSuccessfully, setCompiledSuccessfully, diagramSvg, diagramError, isGeneratingDiagram, handleGenerateDiagram };
}
