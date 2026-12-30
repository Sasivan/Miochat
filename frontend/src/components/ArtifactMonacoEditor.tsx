/*
 * Libre WebUI
 * Copyright (C) 2025 Kroonen AI, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at:
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import React, { useEffect, useRef } from 'react';
import {
  editor as monacoEditor,
  KeyCode,
  KeyMod,
  Uri,
} from 'monaco-editor/editor/editor.api.js';

// Pre-import delayed singleton services before StandaloneServices.initialize() runs,
// avoiding Vite/Rolldown lazy-chunk DI race conditions (UNKNOWN service errors).
import 'monaco-editor/editor/common/services/treeViewsDndService.js';
import 'monaco-editor/editor/contrib/codelens/browser/codeLensCache.js';
import 'monaco-editor/editor/contrib/documentSymbols/browser/outlineModel.js';
import 'monaco-editor/editor/contrib/suggest/browser/suggestMemory.js';

import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js';
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard.js';
import 'monaco-editor/editor/contrib/comment/browser/comment.js';
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js';
import 'monaco-editor/editor/contrib/cursorUndo/browser/cursorUndo.js';
import 'monaco-editor/editor/contrib/find/browser/findController.js';
import 'monaco-editor/editor/contrib/folding/browser/folding.js';
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution.js';
import 'monaco-editor/editor/contrib/indentation/browser/indentation.js';
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js';
import 'monaco-editor/editor/contrib/multicursor/browser/multicursor.js';
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js';
import { FindWidget } from 'monaco-editor/editor/contrib/find/browser/findWidget.js';

import 'monaco-editor/languages/definitions/css/register.js';
import 'monaco-editor/languages/definitions/html/register.js';
import 'monaco-editor/languages/definitions/javascript/register.js';
import 'monaco-editor/languages/definitions/less/register.js';
import 'monaco-editor/languages/definitions/markdown/register.js';
import 'monaco-editor/languages/definitions/scss/register.js';
import 'monaco-editor/languages/definitions/typescript/register.js';
import 'monaco-editor/languages/definitions/xml/register.js';

import 'monaco-editor/languages/features/css/register.js';
import 'monaco-editor/languages/features/html/register.js';
import { jsonDefaults } from 'monaco-editor/languages/features/json/register.js';
import {
  javascriptDefaults,
  JsxEmit,
  ScriptTarget,
  typescriptDefaults,
} from 'monaco-editor/languages/features/typescript/register.js';

import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import cssWorker from 'monaco-editor/language/css/css.worker.js?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker.js?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';

import type {
  ArtifactEditorProfileMode,
  SupportedArtifactEditorLanguage,
} from '@/utils/artifactEditor';

const FIND_WIDGET_PATCH_KEY = '__monacoFindWidgetTabIndexPatchApplied';
const FIND_WIDGET_ORIG_TABINDEX = 'monacoFindWidgetOriginalTabIndex';

interface FindWidgetWithDom {
  _domNode?: HTMLElement;
}

function setFindWidgetFocusability(
  widget: FindWidgetWithDom,
  revealed: boolean
): void {
  const domNode = widget?._domNode;
  if (!domNode) return;
  const targets = domNode.querySelectorAll(
    'input, textarea, [tabindex], [role="button"], [role="checkbox"]'
  );
  for (const el of targets) {
    if (!(el instanceof HTMLElement)) continue;
    if (revealed) {
      if (!(FIND_WIDGET_ORIG_TABINDEX in el.dataset)) continue;
      const original = el.dataset[FIND_WIDGET_ORIG_TABINDEX];
      if (original === '') {
        el.removeAttribute('tabindex');
      } else {
        el.tabIndex = Number(original);
      }
      delete el.dataset[FIND_WIDGET_ORIG_TABINDEX];
    } else {
      if (!(FIND_WIDGET_ORIG_TABINDEX in el.dataset)) {
        el.dataset[FIND_WIDGET_ORIG_TABINDEX] =
          el.getAttribute('tabindex') ?? '';
      }
      el.tabIndex = -1;
    }
  }
}

const findWidgetProto = FindWidget.prototype as unknown as Record<
  string,
  unknown
>;
if (!findWidgetProto[FIND_WIDGET_PATCH_KEY]) {
  const origReveal = findWidgetProto._reveal as (...args: unknown[]) => unknown;
  const origHide = findWidgetProto._hide as (...args: unknown[]) => unknown;
  findWidgetProto._reveal = function (
    this: FindWidgetWithDom,
    ...args: unknown[]
  ) {
    origReveal.apply(this, args);
    setFindWidgetFocusability(this, true);
  };
  findWidgetProto._hide = function (
    this: FindWidgetWithDom,
    ...args: unknown[]
  ) {
    origHide.apply(this, args);
    setFindWidgetFocusability(this, false);
  };
  findWidgetProto[FIND_WIDGET_PATCH_KEY] = true;
}

let monacoConfigured = false;

function ensureMonacoEnvironment(): void {
  if (monacoConfigured || typeof self === 'undefined') {
    return;
  }
  monacoConfigured = true;

  const target = self as typeof self & {
    MonacoEnvironment?: {
      getWorker: (moduleId: string, label: string) => Worker;
    };
  };

  target.MonacoEnvironment = {
    getWorker(_moduleId: string, label: string): Worker {
      switch (label) {
        case 'json':
          return new jsonWorker();
        case 'css':
        case 'scss':
        case 'less':
          return new cssWorker();
        case 'html':
        case 'handlebars':
        case 'razor':
          return new htmlWorker();
        case 'typescript':
        case 'javascript':
          return new tsWorker();
        default:
          return new editorWorker();
      }
    },
  };

  const compilerOptions = {
    target: ScriptTarget.ES2020,
    jsx: JsxEmit.ReactJSX,
    allowJs: true,
    allowNonTsExtensions: true,
    noEmit: true,
  };
  javascriptDefaults.setCompilerOptions(compilerOptions);
  typescriptDefaults.setCompilerOptions(compilerOptions);
  javascriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: false,
  });
  typescriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: false,
  });
  jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: false,
    trailingCommas: 'error',
    enableSchemaRequest: false,
  });
}

function getEditorOptions(
  profileMode: ArtifactEditorProfileMode,
  readOnly: boolean,
  ariaLabel: string
): monacoEditor.IStandaloneEditorConstructionOptions {
  const isLite = profileMode === 'large-lite';
  return {
    automaticLayout: true,
    lineNumbers: 'on',
    minimap: { enabled: false },
    tabSize: 2,
    insertSpaces: true,
    scrollBeyondLastLine: false,
    accessibilitySupport: 'auto',
    ariaLabel,
    readOnly,
    folding: !isLite,
    wordWrap: isLite ? 'off' : 'on',
    hover: { enabled: isLite ? 'off' : 'on' },
    bracketPairColorization: { enabled: !isLite },
    occurrencesHighlight: isLite ? 'off' : 'singleFile',
    quickSuggestions: !isLite,
    renderLineHighlight: isLite ? 'none' : 'line',
    fontSize: 13,
    padding: { top: 8, bottom: 8 },
  };
}

export interface ArtifactMonacoEditorProps {
  value: string;
  language: SupportedArtifactEditorLanguage;
  modelUri: string;
  isDark: boolean;
  profileMode: ArtifactEditorProfileMode;
  ariaLabel: string;
  readOnly?: boolean;
  onChange: (nextValue: string) => void;
  onApply?: () => void;
}

export const ArtifactMonacoEditor: React.FC<ArtifactMonacoEditorProps> = ({
  value,
  language,
  modelUri,
  isDark,
  profileMode,
  ariaLabel,
  readOnly = false,
  onChange,
  onApply,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monacoEditor.IStandaloneCodeEditor | null>(null);
  const modelRef = useRef<monacoEditor.ITextModel | null>(null);
  const changeListenerRef = useRef<{ dispose: () => void } | null>(null);
  const applyingExternalValueRef = useRef(false);

  const onChangeRef = useRef(onChange);
  const onApplyRef = useRef(onApply);
  const valueRef = useRef(value);
  const languageRef = useRef(language);
  const modelUriRef = useRef(modelUri);
  const isDarkRef = useRef(isDark);
  const profileModeRef = useRef(profileMode);
  const readOnlyRef = useRef(readOnly);
  const ariaLabelRef = useRef(ariaLabel);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    onApplyRef.current = onApply;
  }, [onApply]);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  useEffect(() => {
    modelUriRef.current = modelUri;
  }, [modelUri]);
  useEffect(() => {
    isDarkRef.current = isDark;
  }, [isDark]);
  useEffect(() => {
    profileModeRef.current = profileMode;
  }, [profileMode]);
  useEffect(() => {
    readOnlyRef.current = readOnly;
  }, [readOnly]);
  useEffect(() => {
    ariaLabelRef.current = ariaLabel;
  }, [ariaLabel]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    ensureMonacoEnvironment();
    monacoEditor.setTheme(isDarkRef.current ? 'vs-dark' : 'vs');

    const uri = Uri.parse(modelUriRef.current);
    const existing = monacoEditor.getModel(uri);
    if (existing) {
      existing.dispose();
    }

    const model = monacoEditor.createModel(
      valueRef.current,
      languageRef.current,
      uri
    );
    modelRef.current = model;

    const instance = monacoEditor.create(container, {
      model,
      theme: isDarkRef.current ? 'vs-dark' : 'vs',
      ...getEditorOptions(
        profileModeRef.current,
        readOnlyRef.current,
        ariaLabelRef.current
      ),
    });
    editorRef.current = instance;

    changeListenerRef.current = instance.onDidChangeModelContent(() => {
      if (applyingExternalValueRef.current) return;
      onChangeRef.current(instance.getValue());
    });

    instance.addCommand(KeyMod.CtrlCmd | KeyCode.KeyS, () => {
      onApplyRef.current?.();
    });

    return () => {
      changeListenerRef.current?.dispose();
      changeListenerRef.current = null;
      instance.setModel(null);
      instance.dispose();
      editorRef.current = null;
      modelRef.current?.dispose();
      modelRef.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = editorRef.current;
    if (!instance) return;

    const nextUri = Uri.parse(modelUri);
    const currentModel = modelRef.current;
    if (
      currentModel &&
      currentModel.uri.toString() === nextUri.toString() &&
      currentModel.getLanguageId() === language
    ) {
      return;
    }

    const previousModel = modelRef.current;
    const collidingModel = monacoEditor.getModel(nextUri);
    instance.setModel(null);
    if (previousModel && !previousModel.isDisposed()) {
      previousModel.dispose();
    }
    if (
      collidingModel &&
      collidingModel !== previousModel &&
      !collidingModel.isDisposed()
    ) {
      collidingModel.dispose();
    }

    const nextModel = monacoEditor.createModel(value, language, nextUri);
    modelRef.current = nextModel;
    applyingExternalValueRef.current = true;
    try {
      instance.setModel(nextModel);
    } finally {
      applyingExternalValueRef.current = false;
    }
  }, [modelUri, language, value]);

  useEffect(() => {
    const model = modelRef.current;
    if (model && !model.isDisposed() && model.getValue() !== value) {
      applyingExternalValueRef.current = true;
      try {
        model.setValue(value);
      } finally {
        applyingExternalValueRef.current = false;
      }
    }
  }, [value]);

  useEffect(() => {
    monacoEditor.setTheme(isDark ? 'vs-dark' : 'vs');
  }, [isDark]);

  useEffect(() => {
    const instance = editorRef.current;
    if (instance) {
      instance.updateOptions(
        getEditorOptions(profileMode, readOnly, ariaLabel)
      );
    }
  }, [profileMode, readOnly, ariaLabel]);

  return (
    <div
      ref={containerRef}
      data-testid='artifact-monaco-editor'
      className='w-full h-full min-h-[240px] rounded-lg overflow-hidden border border-gray-200 dark:border-dark-200'
    />
  );
};

export default ArtifactMonacoEditor;
