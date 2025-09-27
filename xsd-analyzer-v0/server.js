const express = require("express");
const cors = require("cors");
const { formidable } = require("formidable");
const { XMLParser } = require("fast-xml-parser");
const axios = require("axios");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.static("public"));
app.use(express.json({ limit: "20mb" }));

// XML Parser configuration
const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  textNodeName: "#text",
  ignoreNameSpace: false,
  removeNSPrefix: false,
  parseAttributeValue: true,
  trimValues: true,
});

// Helper function to safely parse XSD content
function parseXsd(content, filename = "unknown") {
  const result = {
    filename,
    targetNamespace: null,
    includes: [],
    imports: [],
    elements: [],
    complexTypes: [],
    simpleTypes: [],
    typeReferences: new Set(),
    parseErrors: [],
  };

  try {
    const parsed = xmlParser.parse(content);
    const schema = parsed["xs:schema"] || parsed.schema || parsed["xsd:schema"];

    if (!schema) {
      result.parseErrors.push("No schema root element found");
      return result;
    }

    // Extract target namespace
    result.targetNamespace =
      schema["@targetNamespace"] || schema["@_targetNamespace"] || null;

    // Process includes
    const includes = Array.isArray(schema["xs:include"])
      ? schema["xs:include"]
      : schema["xs:include"]
      ? [schema["xs:include"]]
      : [];
    includes.forEach((inc) => {
      if (inc["@schemaLocation"]) {
        result.includes.push(inc["@schemaLocation"]);
      }
    });

    // Process imports
    const imports = Array.isArray(schema["xs:import"])
      ? schema["xs:import"]
      : schema["xs:import"]
      ? [schema["xs:import"]]
      : [];
    imports.forEach((imp) => {
      result.imports.push({
        namespace: imp["@namespace"] || null,
        schemaLocation: imp["@schemaLocation"] || null,
      });
    });

    // Process elements
    const elements = Array.isArray(schema["xs:element"])
      ? schema["xs:element"]
      : schema["xs:element"]
      ? [schema["xs:element"]]
      : [];
    elements.forEach((el) => {
      if (el["@name"]) {
        const element = { name: el["@name"], type: el["@type"] || "anonymous" };
        result.elements.push(element);
        if (el["@type"]) {
          result.typeReferences.add(el["@type"]);
        }
      }
    });

    // Process complex types
    const complexTypes = Array.isArray(schema["xs:complexType"])
      ? schema["xs:complexType"]
      : schema["xs:complexType"]
      ? [schema["xs:complexType"]]
      : [];
    complexTypes.forEach((ct) => {
      if (ct["@name"]) {
        result.complexTypes.push({ name: ct["@name"] });
      }
    });

    // Process simple types
    const simpleTypes = Array.isArray(schema["xs:simpleType"])
      ? schema["xs:simpleType"]
      : schema["xs:simpleType"]
      ? [schema["xs:simpleType"]]
      : [];
    simpleTypes.forEach((st) => {
      if (st["@name"]) {
        result.simpleTypes.push({ name: st["@name"] });
      }
    });

    // Extract type references from attributes and nested elements
    function extractTypeReferences(obj) {
      if (typeof obj === "object" && obj !== null) {
        if (obj["@type"]) {
          result.typeReferences.add(obj["@type"]);
        }
        if (obj["@base"]) {
          result.typeReferences.add(obj["@base"]);
        }
        if (obj["@ref"]) {
          result.typeReferences.add(obj["@ref"]);
        }
        if (obj["@itemType"]) {
          result.typeReferences.add(obj["@itemType"]);
        }

        Object.values(obj).forEach((value) => {
          if (Array.isArray(value)) {
            value.forEach(extractTypeReferences);
          } else if (typeof value === "object") {
            extractTypeReferences(value);
          }
        });
      }
    }
    extractTypeReferences(schema);
  } catch (error) {
    result.parseErrors.push(`Parse error: ${error.message}`);
  }

  // Convert Set to Array for JSON serialization
  result.typeReferences = Array.from(result.typeReferences);

  return result;
}

// Helper function to build dependency graph
function buildGraph(schemas) {
  const nodes = schemas.map((s) => s.filename);
  const edges = [];

  schemas.forEach((schema) => {
    // Add edges for includes
    schema.includes.forEach((include) => {
      // Try to resolve by exact match first, then by basename
      let target = schemas.find((s) => s.filename === include);
      if (!target) {
        const baseName = path.basename(include);
        target = schemas.find((s) => path.basename(s.filename) === baseName);
      }

      edges.push({
        from: schema.filename,
        to: target ? target.filename : include,
        type: "include",
        resolved: !!target,
      });
    });

    // Add edges for imports
    schema.imports.forEach((imp) => {
      if (imp.schemaLocation) {
        let target = schemas.find((s) => s.filename === imp.schemaLocation);
        if (!target) {
          const baseName = path.basename(imp.schemaLocation);
          target = schemas.find((s) => path.basename(s.filename) === baseName);
        }

        edges.push({
          from: schema.filename,
          to: target ? target.filename : imp.schemaLocation,
          type: "import",
          namespace: imp.namespace,
          resolved: !!target,
        });
      }
    });
  });

  return { nodes, edges };
}

// Helper function to detect cycles using DFS
function detectCycles(graph) {
  const visited = new Set();
  const recStack = new Set();
  const cycles = [];

  function dfs(node, path) {
    if (recStack.has(node)) {
      const cycleStart = path.indexOf(node);
      cycles.push(path.slice(cycleStart));
      return;
    }

    if (visited.has(node)) return;

    visited.add(node);
    recStack.add(node);

    const outgoingEdges = graph.edges.filter(
      (edge) => edge.from === node && edge.resolved
    );
    outgoingEdges.forEach((edge) => {
      dfs(edge.to, [...path, node]);
    });

    recStack.delete(node);
  }

  graph.nodes.forEach((node) => {
    if (!visited.has(node)) {
      dfs(node, []);
    }
  });

  return cycles;
}

// Helper function to detect orphan types
function detectOrphans(schemas) {
  const declaredTypes = new Set();
  const referencedTypes = new Set();

  schemas.forEach((schema) => {
    // Collect all declared types
    schema.complexTypes.forEach((ct) => {
      declaredTypes.add(`${schema.targetNamespace || ""}:${ct.name}`);
      declaredTypes.add(ct.name); // Also add without namespace
    });
    schema.simpleTypes.forEach((st) => {
      declaredTypes.add(`${schema.targetNamespace || ""}:${st.name}`);
      declaredTypes.add(st.name); // Also add without namespace
    });

    // Collect all referenced types
    schema.typeReferences.forEach((ref) => {
      referencedTypes.add(ref);
      // Also add without prefix if it has one
      if (ref.includes(":")) {
        referencedTypes.add(ref.split(":")[1]);
      }
    });
  });

  // Find orphans (declared but not referenced)
  const orphans = [];
  declaredTypes.forEach((type) => {
    if (
      !referencedTypes.has(type) &&
      !type.startsWith("xs:") &&
      !type.startsWith("xsd:")
    ) {
      orphans.push(type);
    }
  });

  return orphans;
}

// Fetch remote URLs with timeout
async function fetchRemoteSchemas(urls) {
  const schemas = [];
  const timeout = 8000; // 8 seconds

  for (const url of urls) {
    try {
      const response = await axios.get(url.trim(), {
        timeout,
        headers: { "User-Agent": "XSD-Analyzer/1.0" },
      });
      const parsed = parseXsd(response.data, url);
      schemas.push(parsed);
    } catch (error) {
      schemas.push({
        filename: url,
        targetNamespace: null,
        includes: [],
        imports: [],
        elements: [],
        complexTypes: [],
        simpleTypes: [],
        typeReferences: [],
        parseErrors: [`Failed to fetch: ${error.message}`],
      });
    }
  }

  return schemas;
}

// Main analyze endpoint
app.post("/analyze", async (req, res) => {
  const form = formidable({
    maxFileSize: 20 * 1024 * 1024, // 20MB limit
    maxTotalFileSize: 20 * 1024 * 1024,
    allowEmptyFiles: false,
    minFileSize: 1,
  });

  try {
    // Use callback-style parsing for better compatibility
    const { fields, files } = await new Promise((resolve, reject) => {
      form.parse(req, (err, fields, files) => {
        if (err) reject(err);
        else resolve({ fields, files });
      });
    });

    const schemas = [];
    const filenames = [];

    // Process uploaded files
    if (files.xsdFiles) {
      const fileList = Array.isArray(files.xsdFiles)
        ? files.xsdFiles
        : [files.xsdFiles];

      for (const file of fileList) {
        const content = fs.readFileSync(file.filepath, "utf8");
        const parsed = parseXsd(
          content,
          file.originalFilename || file.newFilename
        );
        schemas.push(parsed);
        filenames.push(parsed.filename);
      }
    }

    // Process remote URLs if provided
    if (fields.remoteUrls) {
      const remoteUrlsValue = Array.isArray(fields.remoteUrls)
        ? fields.remoteUrls[0]
        : fields.remoteUrls;
      if (remoteUrlsValue) {
        const urls = remoteUrlsValue.split(",").filter((url) => url.trim());
        if (urls.length > 0) {
          const remoteSchemas = await fetchRemoteSchemas(urls);
          schemas.push(...remoteSchemas);
          filenames.push(...remoteSchemas.map((s) => s.filename));
        }
      }
    }

    if (schemas.length === 0) {
      return res.status(400).json({ error: "No XSD files provided" });
    }

    // Build dependency graph and detect issues
    const graph = buildGraph(schemas);
    const cycles = detectCycles(graph);
    const orphans = detectOrphans(schemas);

    // Generate comprehensive report
    const report = {
      generatedAt: new Date().toISOString(),
      files: filenames,
      schemas: schemas,
      graph: graph,
      cycles: cycles,
      orphans: orphans,
      summary: {
        totalFiles: schemas.length,
        totalElements: schemas.reduce((sum, s) => sum + s.elements.length, 0),
        totalComplexTypes: schemas.reduce(
          (sum, s) => sum + s.complexTypes.length,
          0
        ),
        totalSimpleTypes: schemas.reduce(
          (sum, s) => sum + s.simpleTypes.length,
          0
        ),
        totalIncludes: schemas.reduce((sum, s) => sum + s.includes.length, 0),
        totalImports: schemas.reduce((sum, s) => sum + s.imports.length, 0),
        filesWithErrors: schemas.filter((s) => s.parseErrors.length > 0).length,
        cyclesDetected: cycles.length,
        orphanTypes: orphans.length,
      },
    };

    res.json(report);
  } catch (error) {
    console.error("Analysis error:", error);
    res.status(500).json({
      error: "Analysis failed",
      details: error.message,
    });
  }
});

// Health check endpoint
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Root endpoint
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`XSD Analyzer server running on port ${PORT}`);
  console.log(`Open http://localhost:${PORT} to use the analyzer`);
});
