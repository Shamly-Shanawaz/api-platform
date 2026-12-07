/*
 * Copyright (c) 2026, WSO2 LLC. (https://www.wso2.com).
 *
 * WSO2 LLC. licenses this file to you under the Apache License,
 * Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package handlers

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	api "github.com/wso2/api-platform/gateway/gateway-controller/pkg/api/management"
	"github.com/wso2/api-platform/gateway/gateway-controller/pkg/api/middleware"
	"github.com/wso2/api-platform/gateway/gateway-controller/pkg/models"
	"github.com/wso2/api-platform/gateway/gateway-controller/pkg/storage"
	"github.com/wso2/api-platform/gateway/gateway-controller/pkg/utils"
	"github.com/wso2/api-platform/httpkit/httputil"
)

// CreateAPIKey implements ServerInterface.CreateAPIKey
// (POST /apis/{id}/api-keys)
// Handles both local key generation and external key injection based on request payload
func (s *APIServer) CreateAPIKey(w http.ResponseWriter, r *http.Request, id string) {
	// Get correlation-aware logger from context
	log := middleware.GetLogger(r, s.logger)
	handle := id
	correlationID := middleware.GetCorrelationID(r)

	// Extract authenticated user from context
	user, ok := s.extractAuthenticatedUser(w, r, "CreateAPIKey", correlationID)
	if !ok {
		return // Error response already sent by extractAuthenticatedUser
	}

	log.Debug("Starting API key creation by generating or injecting a new key",
		slog.String("handle", handle),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	// Parse and validate request body
	var request api.APIKeyCreationRequest
	if err := s.bindRequestBody(r, &request); err != nil {
		log.Error("Failed to parse request body for API key creation",
			slog.Any("error", err),
			slog.String("handle", handle),
			slog.String("correlation_id", correlationID))
		httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
			Status:  "error",
			Message: fmt.Sprintf("Invalid request body: %v", err),
		})
		return
	}

	// Prepare parameters
	params := utils.APIKeyCreationParams{
		Kind:          models.KindRestApi,
		Handle:        handle,
		Request:       request,
		User:          user,
		CorrelationID: correlationID,
		Logger:        log,
	}

	result, err := s.apiKeyService.CreateAPIKey(params)
	if err != nil {
		// Check error type to determine appropriate status code
		if strings.Contains(err.Error(), "not found") {
			httputil.WriteJSON(w, http.StatusNotFound, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else if storage.IsConflictError(err) || strings.Contains(err.Error(), "already exists") {
			httputil.WriteJSON(w, http.StatusConflict, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else if errors.Is(err, utils.ErrAPIKeyExpirationInPast) || errors.Is(err, utils.ErrUnsupportedAPIKeyExpirationUnit) || errors.Is(err, utils.ErrInvalidAPIKeyValue) {
			httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else {
			log.Error("Failed to create API key",
				slog.Any("error", err),
				slog.String("handle", handle),
				slog.String("correlation_id", correlationID))
			httputil.WriteJSON(w, http.StatusInternalServerError, api.ErrorResponse{
				Status:  "error",
				Message: "internal server error",
			})
		}
		return
	}

	log.Info("API key creation completed",
		slog.String("handle", handle),
		slog.String("key name", result.Response.ApiKey.Name),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	// Return the response using the generated schema
	httputil.WriteJSON(w, http.StatusCreated, result.Response)
}

// RevokeAPIKey implements ServerInterface.RevokeAPIKey
// (DELETE /apis/{id}/api-keys/{apiKeyName})
func (s *APIServer) RevokeAPIKey(w http.ResponseWriter, r *http.Request, id string, apiKeyName string) {
	// Get correlation-aware logger from context
	log := middleware.GetLogger(r, s.logger)
	handle := id
	correlationID := middleware.GetCorrelationID(r)

	// Extract authenticated user from context
	user, ok := s.extractAuthenticatedUser(w, r, "RevokeAPIKey", correlationID)
	if !ok {
		return // Error response already sent by extractAuthenticatedUser
	}

	log.Debug("Starting API key revocation",
		slog.String("handle", handle),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	// Prepare parameters
	params := utils.APIKeyRevocationParams{
		Handle:        handle,
		APIKeyName:    apiKeyName,
		User:          user,
		CorrelationID: correlationID,
		Logger:        log,
	}

	result, err := s.apiKeyService.RevokeAPIKey(params)
	if err != nil {
		// Check error type to determine appropriate status code
		if strings.Contains(err.Error(), "not found") {
			httputil.WriteJSON(w, http.StatusNotFound, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else {
			log.Error("Failed to revoke API key",
				slog.Any("error", err),
				slog.String("handle", handle),
				slog.String("correlation_id", correlationID))
			httputil.WriteJSON(w, http.StatusInternalServerError, api.ErrorResponse{
				Status:  "error",
				Message: "internal server error",
			})
		}
		return
	}

	log.Info("API key revoked successfully",
		slog.String("handle", handle),
		slog.String("key", apiKeyName),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	// Return the response using the generated schema
	httputil.WriteJSON(w, http.StatusOK, result.Response)
}

// UpdateAPIKey implements ServerInterface.UpdateAPIKey
// (PUT /apis/{id}/api-keys/{apiKeyName})
func (s *APIServer) UpdateAPIKey(w http.ResponseWriter, r *http.Request, id string, apiKeyName string) {
	// Get correlation-aware logger from context
	log := middleware.GetLogger(r, s.logger)
	handle := id
	correlationID := middleware.GetCorrelationID(r)

	// Extract authenticated user from context
	user, ok := s.extractAuthenticatedUser(w, r, "UpdateAPIKey", correlationID)
	if !ok {
		return // Error response already sent by extractAuthenticatedUser
	}

	log.Debug("Starting API key update",
		slog.String("handle", handle),
		slog.String("key_name", apiKeyName),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	// Parse and validate request body
	var request api.APIKeyCreationRequest
	if err := s.bindRequestBody(r, &request); err != nil {
		log.Warn("Invalid request body for API key update",
			slog.Any("error", err),
			slog.String("handle", handle),
			slog.String("correlation_id", correlationID))
		httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
			Status:  "error",
			Message: fmt.Sprintf("Invalid request body: %v", err),
		})
		return
	}

	// If plain-text API key is not provided, return an error
	if request.ApiKey == nil || strings.TrimSpace(*request.ApiKey) == "" {
		httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
			Status:  "error",
			Message: "apiKey is required",
		})
		return
	}

	// Prepare parameters
	params := utils.APIKeyUpdateParams{
		Kind:          models.KindRestApi,
		Handle:        handle,
		APIKeyName:    apiKeyName,
		Request:       request,
		User:          user,
		CorrelationID: correlationID,
		Logger:        log,
	}

	result, err := s.apiKeyService.UpdateAPIKey(params)
	if err != nil {
		// Check error type to determine appropriate status code
		if storage.IsOperationNotAllowedError(err) {
			httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else if strings.Contains(err.Error(), "not found") {
			httputil.WriteJSON(w, http.StatusNotFound, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else if storage.IsConflictError(err) || strings.Contains(err.Error(), "already exists") {
			httputil.WriteJSON(w, http.StatusConflict, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else if errors.Is(err, utils.ErrAPIKeyExpirationInPast) || errors.Is(err, utils.ErrUnsupportedAPIKeyExpirationUnit) || errors.Is(err, utils.ErrInvalidAPIKeyValue) {
			httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else {
			log.Error("Failed to update API key",
				slog.Any("error", err),
				slog.String("handle", handle),
				slog.String("correlation_id", correlationID))
			httputil.WriteJSON(w, http.StatusInternalServerError, api.ErrorResponse{
				Status:  "error",
				Message: "internal server error",
			})
		}
		return
	}

	log.Info("API key updated successfully",
		slog.String("handle", handle),
		slog.String("key_name", apiKeyName),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	httputil.WriteJSON(w, http.StatusOK, result.Response)
}

// RegenerateAPIKey implements ServerInterface.RegenerateAPIKey
// (POST /apis/{id}/api-keys/{apiKeyName}/regenerate)
func (s *APIServer) RegenerateAPIKey(w http.ResponseWriter, r *http.Request, id string, apiKeyName string) {
	// Get correlation-aware logger from context
	log := middleware.GetLogger(r, s.logger)
	handle := id
	correlationID := middleware.GetCorrelationID(r)

	// Extract authenticated user from context
	user, ok := s.extractAuthenticatedUser(w, r, "RegenerateAPIKey", correlationID)
	if !ok {
		return // Error response already sent by extractAuthenticatedUser
	}

	log.Debug("Starting API key rotation",
		slog.String("handle", handle),
		slog.String("key name", apiKeyName),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	// Parse and validate request body
	var request api.APIKeyRegenerationRequest
	if err := s.bindRequestBody(r, &request); err != nil {
		log.Warn("Invalid request body for API key rotation",
			slog.Any("error", err),
			slog.String("handle", handle),
			slog.String("correlation_id", correlationID))
		httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
			Status:  "error",
			Message: fmt.Sprintf("Invalid request body: %v", err),
		})
		return
	}

	// Prepare parameters
	params := utils.APIKeyRegenerationParams{
		Handle:        handle,
		APIKeyName:    apiKeyName,
		Request:       request,
		User:          user,
		CorrelationID: correlationID,
		Logger:        log,
	}

	result, err := s.apiKeyService.RegenerateAPIKey(params)
	if err != nil {
		// Check error type to determine appropriate status code
		if strings.Contains(err.Error(), "not found") {
			httputil.WriteJSON(w, http.StatusNotFound, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else if errors.Is(err, utils.ErrAPIKeyExpirationInPast) || errors.Is(err, utils.ErrUnsupportedAPIKeyExpirationUnit) {
			httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else {
			log.Error("Failed to regenerate API key",
				slog.Any("error", err),
				slog.String("handle", handle),
				slog.String("correlation_id", correlationID))
			httputil.WriteJSON(w, http.StatusInternalServerError, api.ErrorResponse{
				Status:  "error",
				Message: "internal server error",
			})
		}
		return
	}

	log.Info("API key rotation completed",
		slog.String("handle", handle),
		slog.String("key_name", apiKeyName),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	httputil.WriteJSON(w, http.StatusOK, result.Response)
}

// ListAPIKeys implements ServerInterface.ListAPIKeys
// (GET /apis/{id}/api-keys)
func (s *APIServer) ListAPIKeys(w http.ResponseWriter, r *http.Request, id string) {
	// Get correlation-aware logger from context
	log := middleware.GetLogger(r, s.logger)
	handle := id
	correlationID := middleware.GetCorrelationID(r)

	// Extract authenticated user from context
	user, ok := s.extractAuthenticatedUser(w, r, "ListAPIKeys", correlationID)
	if !ok {
		return // Error response already sent by extractAuthenticatedUser
	}

	log.Debug("Starting API key listing",
		slog.String("handle", handle),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	// Prepare parameters
	params := utils.ListAPIKeyParams{
		Handle:        handle,
		User:          user,
		CorrelationID: correlationID,
		Logger:        log,
	}

	result, err := s.apiKeyService.ListAPIKeys(params)
	if err != nil {
		// Check error type to determine appropriate status code
		if strings.Contains(err.Error(), "not found") {
			httputil.WriteJSON(w, http.StatusNotFound, api.ErrorResponse{
				Status:  "error",
				Message: err.Error(),
			})
		} else {
			log.Error("Failed to list API keys",
				slog.Any("error", err),
				slog.String("handle", handle),
				slog.String("correlation_id", correlationID))
			httputil.WriteJSON(w, http.StatusInternalServerError, api.ErrorResponse{
				Status:  "error",
				Message: "internal server error",
			})
		}
		return
	}

	log.Info("API key listing completed",
		slog.String("handle", handle),
		slog.String("user", user.UserID),
		slog.String("correlation_id", correlationID))

	// Return the response using the generated schema
	httputil.WriteJSON(w, http.StatusOK, result.Response)
}

// subscribableKindNames names the kinds that take subscriptions, in the order a handle is looked up,
// for messages: "a REST API", "an MCP proxy", "an Agent".
var subscribableKindNames = []struct{ kind, name string }{
	{models.KindRestApi, "a REST API"},
	{models.KindMcp, "an MCP proxy"},
	{models.KindAgent, "an Agent"},
}

// resolveAPIIDByHandle resolves the ID or handle of a REST API, an MCP proxy or an Agent to its internal
// deployment ID. Returns (apiID, nil) on success; on failure writes the HTTP response and returns ("", err).
func (s *APIServer) resolveAPIIDByHandle(w http.ResponseWriter, r *http.Request, handle string, log *slog.Logger) (string, error) {
	// First, try treating the input as a deployment ID.
	cfgByID, err := s.db.GetConfig(handle)
	if err != nil {
		if !storage.IsNotFoundError(err) {
			log.Error("Failed to look up API configuration by ID",
				slog.String("id", handle),
				slog.Any("error", err))
			httputil.WriteJSON(w, http.StatusInternalServerError, api.ErrorResponse{
				Status:  "error",
				Message: "Failed to resolve API identifier",
			})
			return "", fmt.Errorf("database error")
		}
	} else if cfgByID != nil {
		if !models.TakesSubscriptions(cfgByID.Kind) {
			log.Warn("Configuration is not a REST API, MCP proxy or Agent",
				slog.String("id", handle),
				slog.String("kind", cfgByID.Kind))
			httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
				Status:  "error",
				Message: fmt.Sprintf("Configuration with identifier '%s' is not a REST API, MCP proxy or Agent", handle),
			})
			return "", fmt.Errorf("invalid api kind")
		}
		return cfgByID.UUID, nil
	}

	// Fallback: resolve by handle (metadata.name). Artifacts of different kinds may share a handle;
	// then the handle can't say which is meant, and the ID must be used.
	var found []*models.StoredConfig
	var foundNames []string
	for _, k := range subscribableKindNames {
		cfg, err := s.db.GetConfigByKindAndHandle(k.kind, handle)
		if err != nil {
			if storage.IsNotFoundError(err) {
				continue
			}
			log.Error("Failed to look up API configuration by handle",
				slog.String("handle", handle),
				slog.String("kind", k.kind),
				slog.Any("error", err))
			httputil.WriteJSON(w, http.StatusInternalServerError, api.ErrorResponse{
				Status:  "error",
				Message: "Failed to resolve API identifier",
			})
			return "", fmt.Errorf("database error")
		}
		if cfg != nil {
			found = append(found, cfg)
			foundNames = append(foundNames, k.name)
		}
	}
	switch len(found) {
	case 0:
		log.Warn("API configuration not found", slog.String("handle_or_id", handle))
		httputil.WriteJSON(w, http.StatusNotFound, api.ErrorResponse{
			Status:  "error",
			Message: fmt.Sprintf("REST API, MCP proxy or Agent with identifier '%s' not found", handle),
		})
		return "", fmt.Errorf("api not found")
	case 1:
		return found[0].UUID, nil
	}
	log.Warn("Handle names artifacts of more than one kind", slog.String("handle", handle))
	httputil.WriteJSON(w, http.StatusBadRequest, api.ErrorResponse{
		Status:  "error",
		Message: fmt.Sprintf("'%s' is the handle of %s; use its ID instead", handle, joinKindNames(foundNames)),
	})
	return "", fmt.Errorf("ambiguous handle")
}

// joinKindNames lists kind names for a message: "both a REST API and an MCP proxy", or
// "a REST API, an MCP proxy and an Agent".
func joinKindNames(names []string) string {
	if len(names) == 2 {
		return "both " + names[0] + " and " + names[1]
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}
