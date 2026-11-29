# File Uploads

## Upload Input File

Upload a file containing a list of inputs (targets, URLs, etc.) for later use in runs.

```bash
curl -X POST http://localhost:8002/tango/api/upload-file \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@targets.txt"
```

**Response:**
```json
{
  "message": "File uploaded",
  "filename": "1704326400000000000_targets.txt",
  "path": "/home/user/tango-core/data/uploads/1704326400000000000_targets.txt",
  "size": 1024,
  "lines": 50
}
```

The returned `path` can be passed as `target_file` in a subsequent `POST /tango/api/runs` request. Files are stored under `<data path>/uploads/` with a nanosecond-timestamp prefix. A request without a `file` form field returns `400` (`No file provided`).

---

## Upload Workflow

Upload a raw YAML workflow file and save it to the workflows directory.

```bash
curl -X POST http://localhost:8002/tango/api/workflow-upload \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@my-custom-workflow.yaml"
```

**Response (201 Created):**
```json
{
  "message": "Workflow uploaded",
  "name": "my-custom-workflow",
  "kind": "module",
  "description": "A custom security workflow",
  "path": "/home/user/tango-core/workflows/modules/my-custom-workflow.yaml"
}
```

The workflow file must be a valid YAML with `.yaml` or `.yml` extension. It will be saved to either the `flows/` or `modules/` subdirectory based on the workflow kind, under its original filename (an existing file with the same name is overwritten).

**Error Responses (400):** `No file provided`, `Only YAML files (.yaml or .yml) are allowed`, `Invalid workflow YAML: ...`, `Workflow validation failed: ...`.

The uploaded workflow is not added to the database index automatically; call `POST /tango/api/workflows/refresh` so it appears in `GET /tango/api/workflows` (see [Workflows](workflows.md)).
