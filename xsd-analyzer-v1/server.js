const express = require('express');
const formidable = require('formidable');
const { XMLParser } = require('fast-xml-parser');
const cors = require('cors');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(express.static('public'));

// XSD parsing and analysis functions
function parseXsd(content) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    parseAttributeValue: true,
    parseNodeValue: true,
    trimValues: true
  });

  try {
    const result = parser.parse(content);
    return { success: true, data: result };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

function extractSchemaInfo(xsdData, filename) {
  const schema = xsdData.schema || xsdData['xsd:schema'] || xsdData;
  const targetNamespace = schema['@_targetNamespace'] || '';
  
  // Extract includes
  const includes = [];
  const includeElements = Array.isArray(schema.include) ? schema.include : (schema.include ? [schema.include] : []);
  includeElements.forEach(include => {
    if (include['@_schemaLocation']) {
      includes.push(include['@_schemaLocation']);
    }
  });

  // Extract imports
  const imports = [];
  const importElements = Array.isArray(schema.import) ? schema.import : (schema.import ? [schema.import] : []);
  importElements.forEach(imp => {
    imports.push({
      namespace: imp['@_namespace'] || '',
      schemaLocation: imp['@_schemaLocation'] || ''
    });
  });

  // Extract elements
  const elements = [];
  const elementList = Array.isArray(schema.element) ? schema.element : (schema.element ? [schema.element] : []);
  elementList.forEach(element => {
    elements.push({
      name: element['@_name'] || '',
      type: element['@_type'] || '',
      minOccurs: element['@_minOccurs'],
      maxOccurs: element['@_maxOccurs']
    });
  });

  // Extract complex types
  const complexTypes = [];
  const complexTypeList = Array.isArray(schema.complexType) ? schema.complexType : (schema.complexType ? [schema.complexType] : []);
  complexTypeList.forEach(type => {
    complexTypes.push({
      name: type['@_name'] || ''
    });
  });

  // Extract simple types
  const simpleTypes = [];
  const simpleTypeList = Array.isArray(schema.simpleType) ? schema.simpleType : (schema.simpleType ? [schema.simpleType] : []);
  simpleTypeList.forEach(type => {
    simpleTypes.push({
      name: type['@_name'] || ''
    });
  });

  // Extract type references from elements
  const typeReferences = [];
  elements.forEach(element => {
    if (element.type) {
      typeReferences.push(element.type);
    }
  });

  return {
    filename,
    targetNamespace,
    includes,
    imports,
    elements,
    complexTypes,
    simpleTypes,
    typeReferences,
    parseErrors: []
  };
}

function buildGraph(schemas) {
  const nodes = schemas.map(schema => ({
    id: schema.filename,
    name: schema.filename,
    targetNamespace: schema.targetNamespace
  }));

  const edges = [];
  schemas.forEach(schema => {
    // Add edges for includes
    schema.includes.forEach(include => {
      const targetSchema = schemas.find(s => 
        s.filename === include || 
        path.basename(s.filename) === path.basename(include)
      );
      if (targetSchema) {
        edges.push({
          from: schema.filename,
          to: targetSchema.filename,
          type: 'include'
        });
      }
    });

    // Add edges for imports
    schema.imports.forEach(imp => {
      if (imp.schemaLocation) {
        const targetSchema = schemas.find(s => 
          s.filename === imp.schemaLocation || 
          path.basename(s.filename) === path.basename(imp.schemaLocation)
        );
        if (targetSchema) {
          edges.push({
            from: schema.filename,
            to: targetSchema.filename,
            type: 'import'
          });
        }
      }
    });
  });

  return { nodes, edges };
}

function detectCycles(graph) {
  const visited = new Set();
  const recursionStack = new Set();
  const cycles = [];

  function dfs(nodeId) {
    if (recursionStack.has(nodeId)) {
      // Cycle detected
      const cycle = Array.from(recursionStack).slice(recursionStack.has(nodeId));
      cycle.push(nodeId);
      cycles.push(cycle);
      return;
    }

    if (visited.has(nodeId)) {
      return;
    }

    visited.add(nodeId);
    recursionStack.add(nodeId);

    const outgoingEdges = graph.edges.filter(edge => edge.from === nodeId);
    outgoingEdges.forEach(edge => {
      dfs(edge.to);
    });

    recursionStack.delete(nodeId);
  }

  graph.nodes.forEach(node => {
    if (!visited.has(node.id)) {
      dfs(node.id);
    }
  });

  return cycles;
}

function findOrphans(schemas) {
  const allTypes = new Set();
  const referencedTypes = new Set();

  // Collect all declared types
  schemas.forEach(schema => {
    schema.complexTypes.forEach(type => allTypes.add(type.name));
    schema.simpleTypes.forEach(type => allTypes.add(type.name));
  });

  // Collect all referenced types
  schemas.forEach(schema => {
    schema.typeReferences.forEach(type => {
      if (type.includes(':')) {
        // QName format
        referencedTypes.add(type.split(':')[1]);
      } else {
        referencedTypes.add(type);
      }
    });
  });

  // Find orphaned types
  const orphans = Array.from(allTypes).filter(type => !referencedTypes.has(type));
  return orphans;
}

// Process analysis logic
async function processAnalysis(fields, files, res) {
  try {
    const uploadedFiles = Object.values(files).flat();
    const remoteUrls = fields.remoteUrls ? fields.remoteUrls[0].split(',').map(url => url.trim()).filter(url => url) : [];

    let schemas = [];
    const allFilenames = [];

    // Process uploaded files
    for (const file of uploadedFiles) {
      try {
        const content = fs.readFileSync(file.path, 'utf8');
        const parseResult = parseXsd(content);
        
        if (parseResult.success) {
          const schemaInfo = extractSchemaInfo(parseResult.data, file.name);
          schemas.push(schemaInfo);
          allFilenames.push(file.name);
        } else {
          schemas.push({
            filename: file.name,
            targetNamespace: '',
            includes: [],
            imports: [],
            elements: [],
            complexTypes: [],
            simpleTypes: [],
            typeReferences: [],
            parseErrors: [parseResult.error]
          });
          allFilenames.push(file.name);
        }
      } catch (error) {
        schemas.push({
          filename: file.name,
          targetNamespace: '',
          includes: [],
          imports: [],
          elements: [],
          complexTypes: [],
          simpleTypes: [],
          typeReferences: [],
          parseErrors: [error.message]
        });
        allFilenames.push(file.name);
      }
    }

    // Fetch and process remote URLs
    for (const url of remoteUrls) {
      try {
        const response = await axios.get(url, { timeout: 8000 });
        const parseResult = parseXsd(response.data);
        
        if (parseResult.success) {
          const schemaInfo = extractSchemaInfo(parseResult.data, url);
          schemas.push(schemaInfo);
          allFilenames.push(url);
        } else {
          schemas.push({
            filename: url,
            targetNamespace: '',
            includes: [],
            imports: [],
            elements: [],
            complexTypes: [],
            simpleTypes: [],
            typeReferences: [],
            parseErrors: [parseResult.error]
          });
          allFilenames.push(url);
        }
      } catch (error) {
        schemas.push({
          filename: url,
          targetNamespace: '',
          includes: [],
          imports: [],
          elements: [],
          complexTypes: [],
          simpleTypes: [],
          typeReferences: [],
          parseErrors: [error.message]
        });
        allFilenames.push(url);
      }
    }

    // Build dependency graph and detect cycles
    const graph = buildGraph(schemas);
    const cycles = detectCycles(graph);
    const orphans = findOrphans(schemas);

    // Generate comprehensive report
    const report = {
      generatedAt: new Date().toISOString(),
      files: allFilenames,
      schemas,
      graph,
      cycles,
      orphans
    };

    res.json(report);

  } catch (error) {
    console.error('Analysis error:', error);
    res.status(500).json({ 
      error: 'Failed to analyze XSD files', 
      details: error.message 
    });
  }
}

// Main analyze endpoint
app.post('/analyze', (req, res) => {
  const form = formidable({
    maxFileSize: 20 * 1024 * 1024, // 20MB limit
    maxFields: 10,
    allowEmptyFiles: false
  });

  form.parse(req, (err, fields, files) => {
    if (err) {
      return res.status(500).json({ error: 'Failed to parse form data', details: err.message });
    }
    
    processAnalysis(fields, files, res);
  });
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`XSD Analyzer server running on http://localhost:${PORT}`);
  console.log(`Upload XSD files at http://localhost:${PORT}`);
});
