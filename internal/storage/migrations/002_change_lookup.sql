CREATE INDEX change_record ON change_log(owner, json_extract(record,'$.kind'), json_extract(record,'$.id'));
CREATE INDEX processed_record ON processed_mutations(owner, json_extract(result,'$.record.kind'), json_extract(result,'$.record.id'));
