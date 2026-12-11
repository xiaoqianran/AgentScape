// Shared identity contract for portable code projects and local browser routes.
export const codeProjectIdPattern = /^[A-Za-z][A-Za-z0-9_-]*$/;
export const isCodeProjectId = id => typeof id==='string' && codeProjectIdPattern.test(id);
