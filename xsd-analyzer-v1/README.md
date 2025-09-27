# XSD Analyzer

A comprehensive web application for analyzing XSD schema files with dependency tracking, cycle detection, and detailed reporting.

## Features

- **Multi-file Upload**: Upload multiple XSD files that may include/import each other
- **Remote Schema Fetching**: Optionally fetch XSD schemas from remote URLs
- **Dependency Analysis**: Track includes/imports and build dependency graphs
- **Cycle Detection**: Identify circular dependencies in schema relationships
- **Orphan Detection**: Find declared types that are never referenced
- **Comprehensive Reporting**: Detailed analysis with HTML tables and raw JSON export
- **Modern UI**: Bootstrap 5 interface with responsive design and interactive features

## Quick Start

1. **Install Dependencies**
   ```bash
   npm install
   ```

2. **Start the Server**
   ```bash
   npm start
   ```
   The server will start on `http://localhost:3000`

3. **Open the Application**
   Navigate to `http://localhost:3000` in your browser

4. **Upload and Analyze**
   - Select one or more XSD files
   - Optionally provide remote XSD URLs (comma-separated)
   - Click "Analyze Schemas" to process

## API Usage

### POST /analyze

Upload XSD files for analysis.

**Request Format**: `multipart/form-data`

**Parameters**:
- `files`: XSD files to analyze (multiple files supported)
- `remoteUrls`: Comma-separated list of remote XSD URLs (optional)

**Response**: JSON object with analysis results

**Example with curl**:
```bash
curl -X POST http://localhost:3000/analyze \
  -F "files=@schema1.xsd" \
  -F "files=@schema2.xsd" \
  -F "remoteUrls=https://example.com/remote-schema.xsd,https://another.com/schema.xsd"
```

**Example with multiple files**:
```bash
curl -X POST http://localhost:3000/analyze \
  -F "files=@./schemas/customer.xsd" \
  -F "files=@./schemas/order.xsd" \
  -F "files=@./schemas/product.xsd"
```

### GET /health

Health check endpoint.

**Response**:
```json
{
  "status": "OK",
  "timestamp": "2025-01-28T10:30:00.000Z"
}
```

## Response Format

The analysis returns a comprehensive JSON report:

```json
{
  "generatedAt": "2025-01-28T10:30:00.000Z",
  "files": ["schema1.xsd", "schema2.xsd"],
  "schemas": [
    {
      "filename": "schema1.xsd",
      "targetNamespace": "http://example.com/schema1",
      "includes": ["common-types.xsd"],
      "imports": [
        {
          "namespace": "http://example.com/common",
          "schemaLocation": "common.xsd"
        }
      ],
      "elements": [
        {
          "name": "customer",
          "type": "CustomerType",
          "minOccurs": "1",
          "maxOccurs": "1"
        }
      ],
      "complexTypes": [
        { "name": "CustomerType" }
      ],
      "simpleTypes": [
        { "name": "EmailType" }
      ],
      "typeReferences": ["CustomerType", "EmailType"],
      "parseErrors": []
    }
  ],
  "graph": {
    "nodes": [
      {
        "id": "schema1.xsd",
        "name": "schema1.xsd",
        "targetNamespace": "http://example.com/schema1"
      }
    ],
    "edges": [
      {
        "from": "schema1.xsd",
        "to": "common.xsd",
        "type": "import"
      }
    ]
  },
  "cycles": [],
  "orphans": ["UnusedType"]
}
```

## Schema Information Extracted

For each XSD file, the analyzer extracts:

- **Basic Info**: filename, target namespace
- **Dependencies**: includes and imports with namespace information
- **Elements**: name, type, occurrence constraints
- **Types**: complex types and simple types
- **References**: all type references found in elements
- **Errors**: any parsing errors encountered

## Analysis Features

### Dependency Graph
- Builds a graph of schema dependencies based on includes/imports
- Nodes represent schema files
- Edges represent include/import relationships

### Cycle Detection
- Identifies circular dependencies in the schema graph
- Helps detect problematic schema designs

### Orphan Detection
- Finds types that are declared but never referenced
- Helps identify unused schema components

### Resolution Status
- Marks whether includes/imports are resolved within the uploaded files
- Highlights unresolved references for attention

## Security Features

- **File Size Limits**: Maximum 20MB total upload size
- **Timeout Protection**: Remote URL fetching times out after 8 seconds
- **Safe Parsing**: Uses fast-xml-parser with safe configuration
- **XSS Prevention**: All displayed content is properly escaped
- **No Code Execution**: Treats all uploaded content as data only

## Error Handling

The application gracefully handles:
- Invalid XSD files (reports parse errors)
- Network timeouts for remote URLs
- Missing or malformed schema references
- Large file uploads (with size limits)

## File Structure

```
xsd-analyzer/
├── package.json          # Dependencies and scripts
├── server.js             # Express server with analysis logic
├── public/
│   └── index.html        # Frontend interface
└── README.md             # This file
```

## Dependencies

- **express**: Web server framework
- **formidable**: File upload handling
- **fast-xml-parser**: Safe XSD parsing
- **cors**: Cross-origin resource sharing
- **axios**: HTTP client for remote URL fetching

## Browser Support

The frontend uses modern web standards and requires:
- ES6+ JavaScript support
- Bootstrap 5 CSS framework
- Bootstrap Icons

Compatible with all modern browsers (Chrome, Firefox, Safari, Edge).

## Extending the Analyzer

The codebase is modular and designed for easy extension:

- **Additional Parsers**: Integrate libxml or Java-based validators
- **Export Formats**: Add XML, CSV, or other export options
- **Validation**: Add schema validation capabilities
- **Visualization**: Enhance the dependency graph with D3.js or similar
- **API Enhancements**: Add filtering, sorting, or advanced query options

## Troubleshooting

**Server won't start**:
- Check if port 3000 is available
- Verify all dependencies are installed with `npm install`

**Upload fails**:
- Ensure files are valid XSD format
- Check file size limits (20MB total)
- Verify network connectivity for remote URLs

**Analysis errors**:
- Check browser console for JavaScript errors
- Verify XSD files are well-formed
- Review server logs for detailed error information

## License

MIT License - feel free to use and modify as needed.
