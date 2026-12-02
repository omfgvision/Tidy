function escapeHtml(value){
  return String(value).replace(/[&<>"']/g, character => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  })[character]);
}

function parseDelimited(source, delimiter){
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for(let index = 0; index < source.length; index++){
    const character = source[index];
    if(quoted){
      if(character === '"' && source[index + 1] === '"'){
        field += '"';
        index++;
      }else if(character === '"'){
        quoted = false;
      }else{
        field += character;
      }
    }else if(character === '"'){
      quoted = true;
    }else if(character === delimiter){
      row.push(field);
      field = '';
    }else if(character === '\n'){
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    }else{
      field += character;
    }
  }
  if(quoted) throw new Error('An opening quote in the table is not closed.');
  if(field.length || row.length){
    row.push(field.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows.filter(values => values.some(value => value.length));
}

function rowsToObjects(rows){
  if(rows.length < 2) throw new Error('The table needs a header and at least one data row.');
  const headers = rows[0].map((value, index) => value.trim() || `column_${index + 1}`);
  if(new Set(headers).size !== headers.length) throw new Error('The table has duplicate column names.');
  return rows.slice(1).map(values => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])));
}

function quoteCell(value, delimiter){
  const text = value == null ? '' : (typeof value === 'object' ? JSON.stringify(value) : String(value));
  return /["\r\n]/.test(text) || text.includes(delimiter) ? `"${text.replace(/"/g, '""')}"` : text;
}

function objectsToDelimited(value, delimiter){
  const rows = Array.isArray(value) ? value : [value];
  if(!rows.length || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))){
    throw new Error('Only an object or an array of objects can become a table.');
  }
  const headers = [...new Set(rows.flatMap(row => Object.keys(row)))];
  if(!headers.length) throw new Error('The data has no columns to convert.');
  return [headers, ...rows.map(row => headers.map(header => row[header]))]
    .map(row => row.map(value => quoteCell(value, delimiter)).join(delimiter))
    .join('\n') + '\n';
}

function htmlToText(source){
  const documentValue = new DOMParser().parseFromString(source, 'text/html');
  return (documentValue.body.innerText || documentValue.body.textContent || '').trim() + '\n';
}

function xmlToText(source){
  const documentValue = new DOMParser().parseFromString(source, 'application/xml');
  if(documentValue.querySelector('parsererror')) throw new Error('The XML is not valid.');
  return (documentValue.documentElement.textContent || '').trim() + '\n';
}

function markdownToText(source){
  return source
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(^|\s)[*_~]{1,2}([^\n]*?)[*_~]{1,2}(?=\s|$)/g, '$1$2')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .trim() + '\n';
}

function textToHtml(source, title){
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>${escapeHtml(title || 'Converted document')}</title>\n</head>\n<body>\n<pre>${escapeHtml(source)}</pre>\n</body>\n</html>\n`;
}

function parseJsonLines(source){
  const lines = source.split(/\r?\n/).filter(line => line.trim());
  if(!lines.length) throw new Error('The JSON Lines file is empty.');
  return lines.map((line, index) => {
    try{return JSON.parse(line);}catch(error){throw new Error(`Line ${index + 1} is not valid JSON.`);}
  });
}

function convertText(source, from, to, options = {}){
  const input = String(from || '').toLowerCase();
  const output = String(to || '').toLowerCase();
  let result;

  if(output === 'html' && ['txt','log','md','markdown'].includes(input)) result = textToHtml(source, options.title);
  else if(output === 'txt' && ['html','htm'].includes(input)) result = htmlToText(source);
  else if(output === 'txt' && ['md','markdown'].includes(input)) result = markdownToText(source);
  else if(input === 'xml' && output === 'txt') result = xmlToText(source);
  else if(['csv','tsv'].includes(input) && output === 'json'){
    result = JSON.stringify(rowsToObjects(parseDelimited(source, input === 'tsv' ? '\t' : ',')), null, 2) + '\n';
  }else if(input === 'tsv' && output === 'csv'){
    result = parseDelimited(source, '\t').map(row => row.map(value => quoteCell(value, ',')).join(',')).join('\n') + '\n';
  }else if(input === 'json' && output === 'csv'){
    result = objectsToDelimited(JSON.parse(source), ',');
  }else if(input === 'jsonl' && output === 'json'){
    result = JSON.stringify(parseJsonLines(source), null, 2) + '\n';
  }else if(input === 'jsonl' && output === 'csv'){
    result = objectsToDelimited(parseJsonLines(source), ',');
  }else{
    throw new Error(`Conversion from .${input || '?'} to .${output || '?'} is not supported.`);
  }

  const mime = {txt:'text/plain',html:'text/html',csv:'text/csv',json:'application/json'}[output] || 'text/plain';
  return {text: result, mime, extension: output};
}

export {convertText, parseDelimited, rowsToObjects, objectsToDelimited};

